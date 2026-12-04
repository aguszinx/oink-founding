import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

test('PostgreSQL reutiliza desafío, limpia vencidos y consume bajo versión y dirección', async () => {
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users (id uuid primary key, is_anonymous boolean not null default true, created_at timestamptz not null default now(), last_sign_in_at timestamptz, raw_user_meta_data jsonb not null default jsonb_build_object()); create table auth.sessions (id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade, created_at timestamptz, updated_at timestamptz, refreshed_at timestamp);');
    await db.exec(await readFile('supabase/migrations/001_recovery.sql', 'utf8'));
    await db.exec(await readFile('supabase/migrations/002_cleanup_recovery.sql', 'utf8'));
    const userA = 'a26d5f13-1481-4ca7-9e4d-966029621ec0';
    const userB = '58c9c054-eccc-45ff-99ee-444e84a3ba9e';
    await db.query('insert into auth.users (id) values ($1),($2)', [userA, userB]);
    const reserve = id => db.query('select public.reserve_recovery_verification($1) as ok', [id]);
    const attempts = await Promise.all(Array.from({ length: 12 }, () => reserve(userA)));
    assert.equal(attempts.filter(r => r.rows[0].ok).length, 10);
    assert.equal((await reserve(userB)).rows[0].ok, true);
    await db.query("update public.recovery_verification_limits set window_started_at=clock_timestamp()-interval '61 seconds' where user_id=$1", [userA]);
    assert.equal((await reserve(userA)).rows[0].ok, true);
    const issueLimit = id => db.query('select public.reserve_recovery_issue($1) as ok', [id]);
    const issueAttempts = await Promise.all(Array.from({ length: 7 }, () => issueLimit(userA)));
    assert.equal(issueAttempts.filter(r => r.rows[0].ok).length, 5);
    assert.equal((await issueLimit(userB)).rows[0].ok, true);
    const sessionA = 'f260ad20-1242-48ac-af4c-a4104506c163';
    const sessionB = '2a05f862-4867-4b5f-b1a5-f7fd0a3a073d';
    const project = '8b423cb0-3a5b-4b57-aed5-5414822ec3fc';
    await db.query('insert into public.projects (id, receiving_address, edit_token_hash) values ($1,$2,$3)', [project, 'address-a', new Uint8Array(32)]);
    const ids = Array.from({ length: 4 }, () => crypto.randomUUID());
    const issue = (id, user = userA, session = sessionA) => db.query("select public.issue_edit_recovery($1,$2,$3,$4,0,$5,clock_timestamp()+interval '5 minutes') as ok", [id, project, user, session, `challenge-${id}`]);
    const first = (await issue(ids[0])).rows[0].ok;
    assert.equal((await issue(ids[1])).rows[0].ok.id, first.id);
    assert.equal((await issue(ids[2], userB, sessionB)).rows[0].ok.id, ids[2]);
    assert.equal((await db.query('select count(*)::int as n from public.edit_recovery_challenges where project_id=$1', [project])).rows[0].n, 2);
    await db.query("update public.edit_recovery_challenges set expires_at=clock_timestamp()-interval '1 second' where id=$1", [ids[0]]);
    assert.equal((await issue(ids[1])).rows[0].ok.id, ids[1]);
    assert.equal((await db.query('select count(*)::int as n from public.edit_recovery_challenges where id=$1', [ids[0]])).rows[0].n, 0);
    await db.query("update public.edit_recovery_challenges set expires_at=clock_timestamp()-interval '1 second' where id=$1", [ids[2]]);
    assert.equal((await db.query('select public.cleanup_expired_recovery_challenges() as deleted')).rows[0].deleted, 1);
    assert.equal((await db.query('select count(*)::int as n from public.edit_recovery_challenges where id=$1', [ids[1]])).rows[0].n, 1);
    const consume = (id, addr) => db.query('select public.consume_edit_recovery($1,$2,$3,$4,$5,$6,$7) as ok', [id, project, userA, sessionA, `challenge-${id}`, addr, new Uint8Array(32).fill(7)]);
    assert.equal((await db.query('select public.consume_edit_recovery($1,$2,$3,$4,$5,$6,$7) as ok', [ids[1], project, userB, sessionB, `challenge-${ids[1]}`, 'address-a', new Uint8Array(32)])).rows[0].ok, false);
    assert.equal((await consume(ids[1], 'address-b')).rows[0].ok, false);
    await db.query("update public.projects set receiving_address='address-b' where id=$1", [project]);
    assert.equal((await consume(ids[1], 'address-a')).rows[0].ok, false);
    await db.query("update public.projects set receiving_address='address-a' where id=$1", [project]);
    const results = await Promise.all([consume(ids[1], 'address-a'), consume(ids[1], 'address-a')]);
    assert.deepEqual(results.map(r => r.rows[0].ok).sort(), [false, true]);
    assert.equal((await consume(ids[1], 'address-a')).rows[0].ok, false);
    const row = (await db.query('select credential_version, edit_token_hash from public.projects where id=$1', [project])).rows[0];
    assert.equal(Number(row.credential_version), 1);
    assert.deepEqual([...row.edit_token_hash], [...new Uint8Array(32).fill(7)]);
  } finally { await db.close(); }
});

test('limpieza de usuarios protege cuentas recientes, sesiones y recuperaciones activas', async () => {
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users (id uuid primary key, is_anonymous boolean not null, created_at timestamptz not null, last_sign_in_at timestamptz, raw_user_meta_data jsonb not null default jsonb_build_object()); create table auth.sessions (id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade, created_at timestamptz, updated_at timestamptz, refreshed_at timestamp);');
    await db.exec(await readFile('supabase/migrations/001_recovery.sql', 'utf8'));
    await db.exec(await readFile('supabase/migrations/004_cleanup_anonymous_users.sql', 'utf8'));
    const [stale, active, recent, permanent, sessionActive, recentIssue, unmarked] = Array.from({ length: 7 }, () => crypto.randomUUID());
    for (const id of [stale, active, recent, permanent, sessionActive, recentIssue, unmarked]) await db.query("insert into auth.users (id,is_anonymous,created_at,last_sign_in_at,raw_user_meta_data) values ($1,$2,now()-interval '60 days',now()-interval '60 days','{\"oink_recovery_only\":true}'::jsonb)", [id, id !== permanent]);
    for (const id of [stale, active, recent, permanent, sessionActive, recentIssue]) await db.query("insert into public.recovery_owned_users (user_id) values ($1)", [id]);
    await db.exec("set role authenticated");
    await assert.rejects(db.query("insert into public.recovery_owned_users (user_id) values ($1)", [unmarked]), /permission denied/);
    await db.exec("reset role");
    await db.query("update auth.users set last_sign_in_at=now() where id=$1", [recent]);
    await db.query("insert into auth.sessions (id,user_id,created_at,updated_at) values ($1,$2,now()-interval '60 days',now())", [crypto.randomUUID(), sessionActive]);
    await db.query("insert into public.recovery_issue_limits values ($1, now(), 1)", [recentIssue]);
    const project = crypto.randomUUID();
    await db.query('insert into public.projects (id,receiving_address,edit_token_hash) values ($1,$2,$3)', [project, 'test', new Uint8Array(32)]);
    await db.query("insert into public.edit_recovery_challenges (id,project_id,requester_user_id,requester_session_id,credential_version,challenge,expires_at) values ($1,$2,$3,$4,0,'active',now()+interval '5 minutes')", [crypto.randomUUID(), project, active, crypto.randomUUID()]);
    assert.equal((await db.query('select public.cleanup_inactive_anonymous_users() as n')).rows[0].n, 1);
    const remaining = (await db.query('select id from auth.users')).rows.map(r => r.id);
    assert.equal(remaining.includes(stale), false);
    for (const id of [active, recent, permanent, sessionActive, recentIssue, unmarked]) assert.equal(remaining.includes(id), true);
    await db.query("update public.edit_recovery_challenges set expires_at=now()-interval '1 second' where requester_user_id=$1", [active]);
    assert.equal((await db.query('select public.cleanup_inactive_anonymous_users() as n')).rows[0].n, 1);
    await db.exec('create table public.project_owners (user_id uuid references auth.users(id) on delete cascade); create table public.contributions (id uuid primary key, project_id uuid references public.projects(id), amount integer);');
    await db.query('insert into public.project_owners values ($1)', [unmarked]);
    await db.query('insert into public.contributions values ($1,$2,2000000)', [crypto.randomUUID(), project]);
    await assert.rejects(db.query('select public.cleanup_inactive_anonymous_users()'), /revisar referencias/);
    assert.equal((await db.query('select count(*)::int as n from public.projects')).rows[0].n, 1);
    assert.equal((await db.query('select count(*)::int as n from public.project_owners')).rows[0].n, 1);
    assert.equal((await db.query('select count(*)::int as n from public.contributions where amount=2000000')).rows[0].n, 1);
  } finally { await db.close(); }
});

test('limpieza de usuarios respeta el límite de 100 por ejecución', async () => {
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users (id uuid primary key, is_anonymous boolean not null, created_at timestamptz not null, last_sign_in_at timestamptz, raw_user_meta_data jsonb not null default jsonb_build_object()); create table auth.sessions (id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade, created_at timestamptz, updated_at timestamptz, refreshed_at timestamp);');
    await db.exec(await readFile('supabase/migrations/001_recovery.sql', 'utf8'));
    await db.exec(await readFile('supabase/migrations/004_cleanup_anonymous_users.sql', 'utf8'));
    await db.exec("insert into auth.users (id,is_anonymous,created_at,raw_user_meta_data) select gen_random_uuid(),true,now()-interval '60 days','{\"oink_recovery_only\":true}'::jsonb from generate_series(1,105)");
    await db.exec('insert into public.recovery_owned_users (user_id) select id from auth.users');
    assert.equal((await db.query('select public.cleanup_inactive_anonymous_users() as n')).rows[0].n, 100);
    assert.equal((await db.query('select count(*)::int as n from auth.users')).rows[0].n, 5);
    assert.equal((await db.query('select public.cleanup_inactive_anonymous_users() as n')).rows[0].n, 5);
  } finally { await db.close(); }
});

test('compensación borra solo cuenta nueva sin referencias y protege datos de aplicación', async () => {
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users (id uuid primary key, is_anonymous boolean not null, created_at timestamptz not null, last_sign_in_at timestamptz); create table auth.sessions (id uuid primary key, user_id uuid references auth.users(id) on delete cascade, created_at timestamptz, updated_at timestamptz, refreshed_at timestamp);');
    await db.exec(await readFile('supabase/migrations/001_recovery.sql', 'utf8'));
    await db.exec(await readFile('supabase/migrations/004_cleanup_anonymous_users.sql', 'utf8'));
    const [fresh, old, permanent, active] = Array.from({ length: 4 }, () => crypto.randomUUID());
    for (const id of [fresh, old, permanent, active]) await db.query('insert into auth.users (id,is_anonymous,created_at) values ($1,$2,now())', [id, id !== permanent]);
    await db.query("update auth.users set created_at=now()-interval '1 day' where id=$1", [old]);
    await db.query('insert into auth.sessions (id,user_id) values ($1,$2)', [crypto.randomUUID(), fresh]);
    await db.query('insert into public.recovery_issue_limits values ($1,now(),1)', [active]);
    const discard = id => db.query('select public.discard_failed_recovery_user($1) as ok', [id]);
    assert.equal((await discard(old)).rows[0].ok, false);
    assert.equal((await discard(permanent)).rows[0].ok, false);
    assert.equal((await discard(active)).rows[0].ok, false);
    await db.exec('set role authenticated');
    await assert.rejects(discard(fresh), /permission denied/);
    await db.exec('reset role');
    assert.equal((await discard(fresh)).rows[0].ok, true);
    assert.equal((await db.query('select count(*)::int as n from auth.sessions where user_id=$1', [fresh])).rows[0].n, 0);
    const project = crypto.randomUUID();
    await db.query('insert into public.projects (id,receiving_address,edit_token_hash) values ($1,$2,$3)', [project, 'test', new Uint8Array(32)]);
    await db.exec('create table public.project_owners (user_id uuid references auth.users(id) on delete cascade); create table public.contributions (id uuid primary key, project_id uuid references public.projects(id));');
    await db.query('insert into public.project_owners values ($1)', [active]);
    await db.query('insert into public.contributions values ($1,$2)', [crypto.randomUUID(), project]);
    await assert.rejects(discard(active), /revisar referencias/);
    assert.equal((await db.query('select count(*)::int as n from public.projects')).rows[0].n, 1);
    assert.equal((await db.query('select count(*)::int as n from public.project_owners')).rows[0].n, 1);
    assert.equal((await db.query('select count(*)::int as n from public.contributions')).rows[0].n, 1);
  } finally { await db.close(); }
});

test('registro atómico de Auth verifica autorización, usuario anónimo y protege datos', async () => {
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users (id uuid primary key, is_anonymous boolean not null, created_at timestamptz not null default now(), last_sign_in_at timestamptz, raw_user_meta_data jsonb not null default jsonb_build_object()); create table auth.sessions (id uuid primary key, user_id uuid references auth.users(id) on delete cascade, created_at timestamptz, updated_at timestamptz, refreshed_at timestamp);');
    for (const file of ['001_recovery.sql', '004_cleanup_anonymous_users.sql', '20261130014138_atomic_recovery_registration.sql']) await db.exec(await readFile(`supabase/migrations/${file}`, 'utf8'));
    const secret = 'aa'.repeat(32); const wrong = 'bb'.repeat(32);
    const hash = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret))).toString('hex');
    const intent = crypto.randomUUID(); const user = crypto.randomUUID();
    const prepare = id => db.query('select public.prepare_recovery_registration($1,$2) as ok', [id, hash]);
    const insert = (id, marker, anonymous = true) => db.query('insert into auth.users (id,is_anonymous,raw_user_meta_data) values ($1,$2,$3)', [id, anonymous, JSON.stringify(marker)]);
    assert.equal((await prepare(intent)).rows[0].ok, true);
    await assert.rejects(insert(crypto.randomUUID(), { oink_recovery_registration: { id: intent, secret: wrong } }), /inválida/);
    await assert.rejects(insert(crypto.randomUUID(), { oink_recovery_registration: { id: intent, secret } }, false), /inválida/);
    await insert(user, { oink_recovery_registration: { id: intent, secret } });
    assert.equal((await db.query('select registration_id from public.recovery_owned_users where user_id=$1', [user])).rows[0].registration_id, intent);
    assert.deepEqual((await db.query('select raw_user_meta_data from auth.users where id=$1', [user])).rows[0].raw_user_meta_data, {});
    await assert.rejects(insert(crypto.randomUUID(), { oink_recovery_registration: { id: intent, secret } }), /inválida/);
    await insert(crypto.randomUUID(), {});
    const expired = crypto.randomUUID(); await prepare(expired);
    await db.query("update public.recovery_registration_intents set expires_at=now()-interval '1 second' where id=$1", [expired]);
    await assert.rejects(insert(crypto.randomUUID(), { oink_recovery_registration: { id: expired, secret } }), /inválida/);
    const rollback = crypto.randomUUID(); await prepare(rollback);
    await db.query('insert into public.recovery_owned_users (user_id) values ($1)', [crypto.randomUUID()]);
    await db.exec('begin');
    await insert(crypto.randomUUID(), { oink_recovery_registration: { id: rollback, secret } });
    await db.exec('rollback');
    assert.equal((await db.query('select count(*)::int as n from public.recovery_registration_intents where id=$1', [rollback])).rows[0].n, 1);
    await db.exec('set role authenticated');
    await assert.rejects(prepare(crypto.randomUUID()), /permission denied/);
    await assert.rejects(db.query('select * from public.recovery_registration_intents'), /permission denied/);
    await db.exec('reset role');
    const project = crypto.randomUUID();
    await db.query('insert into public.projects (id,receiving_address,edit_token_hash) values ($1,$2,$3)', [project, 'test', new Uint8Array(32)]);
    await db.exec('create table public.contributions (id uuid primary key, project_id uuid references public.projects(id));');
    await db.query('insert into public.contributions values ($1,$2)', [crypto.randomUUID(), project]);
    await prepare(crypto.randomUUID());
    assert.equal((await db.query('select count(*)::int as n from public.recovery_registration_intents where id=$1', [expired])).rows[0].n, 0);
    assert.equal((await db.query('select count(*)::int as n from public.projects')).rows[0].n, 1);
    assert.equal((await db.query('select count(*)::int as n from public.contributions')).rows[0].n, 1);
  } finally { await db.close(); }
});

test('CAPTCHA verificado se consume una sola vez sin afectar proyectos ni aportes', async () => {
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users (id uuid primary key, is_anonymous boolean not null, created_at timestamptz default now(), last_sign_in_at timestamptz, raw_user_meta_data jsonb default jsonb_build_object()); create table auth.sessions (id uuid primary key, user_id uuid references auth.users(id) on delete cascade, created_at timestamptz, updated_at timestamptz, refreshed_at timestamp);');
    for (const file of ['001_recovery.sql','004_cleanup_anonymous_users.sql','20261130014138_atomic_recovery_registration.sql','20261130014516_protect_recovery_registration_captcha.sql']) await db.exec(await readFile(`supabase/migrations/${file}`, 'utf8'));
    const project = crypto.randomUUID(); await db.query('insert into public.projects (id,receiving_address,edit_token_hash) values ($1,$2,$3)', [project,'test',new Uint8Array(32)]);
    await db.exec('create table public.contributions (id uuid primary key, project_id uuid references public.projects(id));');
    await db.query('insert into public.contributions values ($1,$2)', [crypto.randomUUID(),project]);
    const token = 'a'.repeat(64), captcha = 'b'.repeat(64);
    const reserve = id => db.query('select public.prepare_recovery_registration($1,$2,$3) as ok', [id,token,captcha]);
    const results = await Promise.all([reserve(crypto.randomUUID()),reserve(crypto.randomUUID())]);
    assert.deepEqual(results.map(r => r.rows[0].ok).sort(), [false,true]);
    assert.equal((await db.query('select count(*)::int as n from public.recovery_registration_intents')).rows[0].n, 1);
    await db.exec('set role authenticated');
    await assert.rejects(db.query('select * from public.recovery_captcha_redemptions'), /permission denied/);
    await db.exec('reset role');
    assert.equal((await db.query('select count(*)::int as n from public.projects')).rows[0].n, 1);
    assert.equal((await db.query('select count(*)::int as n from public.contributions')).rows[0].n, 1);
  } finally { await db.close(); }
});

test('limita globalmente las reservas y libera cuota sin modificar proyectos ni aportes', async () => {
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users (id uuid primary key, is_anonymous boolean not null, created_at timestamptz default now(), last_sign_in_at timestamptz, raw_user_meta_data jsonb default jsonb_build_object()); create table auth.sessions (id uuid primary key, user_id uuid references auth.users(id) on delete cascade, created_at timestamptz, updated_at timestamptz, refreshed_at timestamp);');
    for (const file of ['001_recovery.sql','004_cleanup_anonymous_users.sql','20261130014138_atomic_recovery_registration.sql','20261130014516_protect_recovery_registration_captcha.sql','20261130015023_rate_limit_recovery_registration.sql']) await db.exec(await readFile(`supabase/migrations/${file}`, 'utf8'));
    const project = crypto.randomUUID(); await db.query('insert into public.projects (id,receiving_address,edit_token_hash) values ($1,$2,$3)', [project,'test',new Uint8Array(32)]);
    await db.exec('create table public.contributions (id uuid primary key, project_id uuid references public.projects(id));');
    await db.query('insert into public.contributions values ($1,$2)', [crypto.randomUUID(),project]);
    const reserve = n => db.query('select public.prepare_recovery_registration($1,$2,$3) as ok', [crypto.randomUUID(), 'a'.repeat(64), n.toString(16).padStart(64,'0')]);
    for (let n = 0; n < 100; n++) assert.equal((await reserve(n)).rows[0].ok, true);
    assert.equal((await reserve(100)).rows[0].ok, false);
    assert.equal((await db.query('select count(*)::int as n from public.recovery_registration_intents')).rows[0].n, 100);
    await db.exec("update public.recovery_captcha_redemptions set expires_at=now()+interval '8 minutes 59 seconds'");
    assert.equal((await reserve(100)).rows[0].ok, true);
    assert.equal((await reserve(100)).rows[0].ok, false);
    assert.equal((await db.query('select count(*)::int as n from public.projects')).rows[0].n, 1);
    assert.equal((await db.query('select count(*)::int as n from public.contributions')).rows[0].n, 1);
  } finally { await db.close(); }
});
