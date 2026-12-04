import { createClient } from '@supabase/supabase-js';
import { recoveryAction } from '../_shared/recovery.mjs';
import { readLimitedBody } from '../_shared/request.mjs';

const url = Deno.env.get('SUPABASE_URL');
const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
const appUrl = Deno.env.get('OINK_APP_URL');
if (!url || !key || !appUrl || new URL(appUrl).protocol !== 'https:') throw new Error('Missing or invalid server configuration');
const origin = new URL(appUrl).origin;
const db = createClient(url, key, { auth: { persistSession: false } });
const store = {
  async reserveIssue(userId: string) {
    const { data, error } = await db.rpc('reserve_recovery_issue', { p_user_id: userId });
    if (error) throw error;
    return data === true;
  },
  async reserveVerification(userId: string) {
    const { data, error } = await db.rpc('reserve_recovery_verification', { p_user_id: userId });
    if (error) throw error;
    return data === true;
  },
  async project(id: string) {
    const { data, error } = await db.from('projects').select('receiving_address,credential_version').eq('id', id).maybeSingle();
    if (error) throw error;
    return data;
  },
  async create(row: { id: string; project_id: string; requester_user_id: string; requester_session_id: string; credential_version: number; challenge: string; expires_at: string }) {
    const { data, error } = await db.rpc('issue_edit_recovery', { p_id: row.id, p_project_id: row.project_id, p_requester_user_id: row.requester_user_id, p_requester_session_id: row.requester_session_id, p_version: row.credential_version, p_challenge: row.challenge, p_expires_at: row.expires_at });
    if (error) throw error;
    return data;
  },
  async challenge(id: string, projectId: string, userId: string, sessionId: string) {
    const { data, error } = await db.from('edit_recovery_challenges').select('*').eq('id', id).eq('project_id', projectId).eq('requester_user_id', userId).eq('requester_session_id', sessionId).maybeSingle();
    if (error) throw error;
    return data;
  },
  async consume(challenge: { id: string; project_id: string; challenge: string }, userId: string, sessionId: string, verifiedAddress: string, tokenHash: string) {
    const { data, error } = await db.rpc('consume_edit_recovery', { p_challenge_id: challenge.id, p_project_id: challenge.project_id, p_requester_user_id: userId, p_requester_session_id: sessionId, p_expected_challenge: challenge.challenge, p_verified_address: verifiedAddress, p_new_token_hash: tokenHash });
    if (error) throw error;
    return data === true;
  },
};
Deno.serve(async request => {
  const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return new Response(JSON.stringify({ error: 'Método no permitido' }), { status: 405, headers });
  try {
    const match = /^Bearer ([^\s]+)$/i.exec(request.headers.get('Authorization') ?? '');
    if (!match) return new Response(JSON.stringify({ error: 'Se requiere una sesión válida' }), { status: 401, headers });
    const { data: auth, error: authError } = await db.auth.getUser(match[1]);
    if (authError || !auth.user) return new Response(JSON.stringify({ error: 'Se requiere una sesión válida' }), { status: 401, headers });
    let sessionId: unknown;
    try {
      const payload = match[1].split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      sessionId = JSON.parse(atob(payload.padEnd(Math.ceil(payload.length / 4) * 4, '='))).session_id;
    } catch {
      return new Response(JSON.stringify({ error: 'Se requiere una sesión válida' }), { status: 401, headers });
    }
    if (typeof sessionId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId)) return new Response(JSON.stringify({ error: 'Se requiere una sesión válida' }), { status: 401, headers });
    const raw = await readLimitedBody(request, 20000);
    if (raw === null) return new Response(JSON.stringify({ error: 'Solicitud demasiado grande' }), { status: 413, headers });
    const result = await recoveryAction(JSON.parse(raw), store, origin, auth.user.id, sessionId);
    return new Response(JSON.stringify(result.body), { status: result.status, headers });
  } catch (error) {
    console.error('Recovery request failed', error instanceof SyntaxError ? 'invalid JSON' : 'server error');
    return new Response(JSON.stringify({ error: error instanceof SyntaxError ? 'Solicitud inválida' : 'Error del servidor' }), { status: error instanceof SyntaxError ? 400 : 500, headers });
  }
});
