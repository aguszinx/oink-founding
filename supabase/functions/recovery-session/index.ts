import { createClient } from '@supabase/supabase-js';
import { createRecoverySession } from '../_shared/recovery-session.mjs';
import { verifyRecoveryCaptcha } from '../_shared/hcaptcha.mjs';
import { readLimitedBody } from '../_shared/request.mjs';

const url = Deno.env.get('SUPABASE_URL');
const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
const appUrl = Deno.env.get('OINK_APP_URL');
const gateSecret = Deno.env.get('OINK_HCAPTCHA_SECRET');
const gateSitekey = Deno.env.get('OINK_HCAPTCHA_SITEKEY');
if (!url || !anonKey || !serviceKey || !appUrl || !gateSecret || !gateSitekey || new URL(appUrl).protocol !== 'https:') throw new Error('Missing or invalid server configuration');
const origin = new URL(appUrl).origin;
const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
Deno.serve(async request => {
  const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'apikey, content-type, authorization, x-client-info', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return new Response(JSON.stringify({ error: 'Método no permitido' }), { status: 405, headers });
  try {
    const raw = await readLimitedBody(request, 10000);
    if (raw === null) return new Response(JSON.stringify({ error: 'Solicitud demasiado grande' }), { status: 413, headers });
    // New client per request: never share authenticated session state between callers.
    const auth = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } }).auth;
    const input = JSON.parse(raw);
    const result = await createRecoverySession(input.captchaToken, input.gateToken, auth, (token: string) => verifyRecoveryCaptcha(token, gateSecret, gateSitekey), async (id: string, tokenHash: string, gateHash: string) => {
      const { data, error } = await admin.rpc('prepare_recovery_registration', { intent_id: id, token_hash: tokenHash, captcha_hash: gateHash });
      if (error) throw error;
      return data === true;
    }, async (userId: string, id: string) => {
      const { data, error } = await admin.from('recovery_owned_users').select('user_id').eq('user_id', userId).eq('registration_id', id).maybeSingle();
      if (error) throw error;
      return data !== null;
    });
    return new Response(JSON.stringify(result.body), { status: result.status, headers });
  } catch (error) {
    console.error('Recovery session failed', error instanceof SyntaxError ? 'invalid JSON' : 'server error');
    return new Response(JSON.stringify({ error: error instanceof SyntaxError ? 'Solicitud inválida' : 'Error del servidor' }), { status: error instanceof SyntaxError ? 400 : 500, headers });
  }
});
