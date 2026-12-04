import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyCip8, paymentAddress } from '../supabase/functions/_shared/cip8.mjs';
import { recoveryAction as runRecovery } from '../supabase/functions/_shared/recovery.mjs';
const requester = 'a26d5f13-1481-4ca7-9e4d-966029621ec0';
const session = 'f260ad20-1242-48ac-af4c-a4104506c163';
const recoveryAction = (input, store, origin) => runRecovery(input, { reserveIssue: async () => true, reserveVerification: async () => true, ...store }, origin, requester, session);

const address = 'addr_test1qzrhurruk2rpympcgnln6t55dyp0ntewaxrja67f9fjskh9dqwj2u3djrag0mene2cm9elu5mdqmcz9zc2rzgq7c5g6qzq6du0';
const message = 'oink:preprod:prueba:47a89d62';
const proof = {
  signature: '845846a201276761646472657373583900877e0c7cb286126c3844ff3d2e946902f9af2ee9872eebc92a650b5cad03a4ae45b21f50fde67956365cff94db41bc08a2c2862403d8a234a166686173686564f4581c6f696e6b3a70726570726f643a7072756562613a343761383964363258407732b1cd377981c4aacd1ff7e1dd927dc8a58c5b86d5eda7799b8a72acf89aaae928174c4692cc9ad23d2f9379a5eca162e5110a177fb1cea0b8329b886b3009',
  key: 'a40101032720062158208cfb22a3a17667e74a15eb62d0d3ab7abbdbd243ea56924cddd62ca272e1fe5d',
};
const secondAddress = 'addr_test1qzf3zw8yd802dclncpffm0wlqtfm5qdnmmnvelzxsm0mmr4dqwj2u3djrag0mene2cm9elu5mdqmcz9zc2rzgq7c5g6q8hvwxs';
const secondProof = {
  signature: '845846a201276761646472657373583900931138e469dea6e3f3c0529dbddf02d3ba01b3dee6ccfc4686dfbd8ead03a4ae45b21f50fde67956365cff94db41bc08a2c2862403d8a234a166686173686564f4581c6f696e6b3a70726570726f643a7072756562613a3931386232633336584056a19625856f5d3ff903ebf9b1d8380595b0e38ae77d659a95123aaa5ffed29ff76b768863b953683f487cc7d7aebb74298b28a78f6a1fa17eaa3f8f6ca1a50a',
  key: 'a4010103272006215820fa26922254881af1cca815e53b3d8858cb943710be3a18fccc08e1de436c1d63',
};
test('verifica dos firmas reales y rechaza alteraciones', () => {
  assert.equal(verifyCip8(address, message, proof), true);
  assert.equal(verifyCip8(secondAddress, 'oink:preprod:prueba:918b2c36', secondProof), true);
  assert.equal(verifyCip8(address, message + 'x', proof), false);
  assert.equal(verifyCip8(secondAddress, message, proof), false);
  assert.equal(verifyCip8(address, message, { ...proof, signature: proof.signature.slice(0, -2) + '00' }), false);
  assert.throws(() => paymentAddress('addr1q92v7p5gwdfzzuug2c637f6sesa9lhz9phzqe0m02y8hl59dqwj2u3djrag0mene2cm9elu5mdqmcz9zc2rzgq7c5g6qfs0sqh'));
});
test('emite desafíos únicos asociados a proyecto y Preprod', async () => {
  const rows = [];
  const store = { project: async () => ({ receiving_address: address, credential_version: 0 }), create: async row => { rows.push(row); return row; } };
  const projectId = '8b423cb0-3a5b-4b57-aed5-5414822ec3fc';
  const a = await recoveryAction({ action: 'challenge', projectId }, store, 'https://example.com');
  const b = await recoveryAction({ action: 'challenge', projectId }, store, 'https://example.com');
  assert.notEqual(a.body.message, b.body.message);
  assert.match(a.body.message, /cardano-preprod/);
  assert.equal(rows.length, 2);
});
test('rechaza expiración y firma modificada antes de consumir', async () => {
  let consumed = false;
  const projectId = '8b423cb0-3a5b-4b57-aed5-5414822ec3fc';
  const challengeId = '3a44eeb8-f345-43cf-b50c-2535fdc702b7';
  const store = { project: async () => ({ receiving_address: address, credential_version: 0 }), challenge: async () => ({ challenge: message, requester_user_id: requester, requester_session_id: session, credential_version: 0, expires_at: new Date(Date.now() - 1000).toISOString() }), consume: async () => { consumed = true; } };
  const result = await recoveryAction({ action: 'verify', projectId, challengeId, proof }, store, 'https://example.com');
  assert.equal(result.status, 400);
  assert.equal(consumed, false);
});

test('solo una solicitud concurrente canjea el desafío y reemplaza el token', async () => {
  const projectId = '8b423cb0-3a5b-4b57-aed5-5414822ec3fc';
  const challengeId = '3a44eeb8-f345-43cf-b50c-2535fdc702b7';
  const project = { receiving_address: address, credential_version: 0 };
  const challenge = { id: challengeId, project_id: projectId, challenge: message, requester_user_id: requester, requester_session_id: session, credential_version: 0, expires_at: new Date(Date.now() + 60000).toISOString() };
  let storedHash = 'previous';
  const store = {
    project: async () => ({ ...project }),
    challenge: async () => ({ ...challenge }),
    consume: async (candidate, userId, sessionId, verifiedAddress, hash) => {
      assert.equal(verifiedAddress, address);
      if (project.credential_version !== candidate.credential_version) return false;
      project.credential_version++;
      storedHash = hash;
      return true;
    },
  };
  const input = { action: 'verify', projectId, challengeId, proof };
  const results = await Promise.all([recoveryAction(input, store, 'https://example.com'), recoveryAction(input, store, 'https://example.com')]);
  assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
  assert.notEqual(storedHash, 'previous');
  const token = results.find(result => result.status === 200).body.editUrl.split('#')[1];
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)));
  assert.equal(storedHash, `\\x${Buffer.from(digest).toString('hex')}`);
  assert.match(results.find(result => result.status === 200).body.editUrl, /^https:\/\/example\.com\/editar\/.+#/);
  assert.equal((await recoveryAction(input, store, 'https://example.com')).status, 400);
});

test('una credencial reemplazada invalida otro desafío de la versión anterior', async () => {
  const projectId = '8b423cb0-3a5b-4b57-aed5-5414822ec3fc';
  const challengeId = '3a44eeb8-f345-43cf-b50c-2535fdc702b7';
  let called = false;
  const store = { project: async () => ({ receiving_address: address, credential_version: 1 }), challenge: async () => ({ challenge: message, requester_user_id: requester, requester_session_id: session, credential_version: 0, expires_at: new Date(Date.now() + 60000).toISOString() }), consume: async () => { called = true; } };
  assert.equal((await recoveryAction({ action: 'verify', projectId, challengeId, proof }, store, 'https://example.com')).status, 400);
  assert.equal(called, false);
});


test('rechaza firma inválida con desafío vigente', async () => {
  const projectId = '8b423cb0-3a5b-4b57-aed5-5414822ec3fc';
  const challengeId = '3a44eeb8-f345-43cf-b50c-2535fdc702b7';
  let consumed = false;
  const store = { project: async () => ({ receiving_address: address, credential_version: 0 }), challenge: async () => ({ challenge: message + 'alterado', requester_user_id: requester, requester_session_id: session, credential_version: 0, expires_at: new Date(Date.now() + 60000).toISOString() }), consume: async () => { consumed = true; } };
  assert.equal((await recoveryAction({ action: 'verify', projectId, challengeId, proof }, store, 'https://example.com')).status, 400);
  assert.equal(consumed, false);
});

test('informa cuando la versión del proyecto cambia', async () => {
  const store = { project: async () => ({ receiving_address: address, credential_version: 0 }), create: async () => false };
  assert.equal((await recoveryAction({ action: 'challenge', projectId: '8b423cb0-3a5b-4b57-aed5-5414822ec3fc' }, store, 'https://example.com')).status, 409);
});

test('limita el cuerpo mientras se lee, incluso sin Content-Length', async () => {
  const { readLimitedBody } = await import('../supabase/functions/_shared/request.mjs');
  let cancelled = false;
  const body = new ReadableStream({
    pull(controller) { controller.enqueue(new Uint8Array(12000)); },
    cancel() { cancelled = true; },
  });
  assert.equal(await readLimitedBody(new Request('https://example.com', { method: 'POST', body, duplex: 'half' }), 20000), null);
  assert.equal(cancelled, true);
  assert.equal(await readLimitedBody(new Request('https://example.com', { method: 'POST', body: '{"ok":true}' }), 20000), '{"ok":true}');
});


test('requiere identidad y limita verificaciones antes de consultar desafíos', async () => {
  let reads = 0;
  const input = { action: 'verify', projectId: '8b423cb0-3a5b-4b57-aed5-5414822ec3fc', challengeId: '3a44eeb8-f345-43cf-b50c-2535fdc702b7', proof };
  const store = { reserveVerification: async () => false, challenge: async () => { reads++; } };
  assert.equal((await runRecovery(input, store, 'https://example.com', undefined)).status, 401);
  assert.equal((await runRecovery(input, store, 'https://example.com', requester, session)).status, 429);
  assert.equal(reads, 0);
});

test('cliente crea una sesión anónima y luego la reutiliza', async () => {
  const { recoverEditRequest } = await import('../src/lib/recovery-client.mjs');
  let session = null;
  let signIns = 0;
  const client = {
    auth: {
      getSession: async () => ({ data: { session }, error: null }),
      setSession: async tokens => { assert.deepEqual(tokens, { access_token: 'example', refresh_token: 'refresh' }); session = tokens; return { error: null }; },
    },
    functions: { invoke: async (name, options) => { if (name === 'recovery-session') { assert.equal(options.body.captchaToken, 'token-de-prueba'); signIns++; return { data: { access_token: 'example', refresh_token: 'refresh' }, error: null }; } return { data: { name, action: options.body.action }, error: null }; } },
  };
  assert.equal((await recoverEditRequest(client, { action: 'challenge' }, async () => ({ authToken: 'token-de-prueba', gateToken: 'token-previo' }))).action, 'challenge');
  assert.equal((await recoverEditRequest(client, { action: 'verify' })).action, 'verify');
  assert.equal(signIns, 1);
});


test('otra sesión no puede canjear el desafío y la emisión respeta cuota', async () => {
  const projectId = '8b423cb0-3a5b-4b57-aed5-5414822ec3fc';
  const challengeId = '3a44eeb8-f345-43cf-b50c-2535fdc702b7';
  let projectReads = 0;
  const store = { reserveIssue: async () => false, reserveVerification: async () => true, project: async () => { projectReads++; return { receiving_address: address, credential_version: 0 }; }, challenge: async () => ({ challenge: message, requester_user_id: requester, requester_session_id: session, credential_version: 0, expires_at: new Date(Date.now() + 60000).toISOString() }) };
  assert.equal((await runRecovery({ action: 'challenge', projectId }, store, 'https://example.com', requester, session)).status, 429);
  assert.equal(projectReads, 0);
  assert.equal((await runRecovery({ action: 'verify', projectId, challengeId, proof }, store, 'https://example.com', requester, '2a05f862-4867-4b5f-b1a5-f7fd0a3a073d')).status, 400);
  assert.equal(projectReads, 0);
});


test('no crea sesión anónima si no se obtiene token CAPTCHA', async () => {
  const { recoverEditRequest } = await import('../src/lib/recovery-client.mjs');
  let called = false;
  const client = { auth: { getSession: async () => ({ data: { session: null }, error: null }), signInAnonymously: async () => { called = true; } } };
  await assert.rejects(recoverEditRequest(client, { action: 'challenge' }), /verificación de seguridad/);
  await assert.rejects(recoverEditRequest(client, { action: 'challenge' }, async () => ''), /verificación de seguridad/);
  assert.equal(called, false);
});


test('la sesión requiere la correspondencia exacta entre autorización y cuenta', async () => {
  const { createRecoverySession } = await import('../supabase/functions/_shared/recovery-session.mjs');
  const user = { id: requester, is_anonymous: true };
  let prepared; let marker;
  const auth = { signInAnonymously: async ({ options }) => {
    assert.equal(options.captchaToken, 'captcha'); marker = options.data.oink_recovery_registration;
    return { data: { user, session: { user, access_token: 'access', refresh_token: 'refresh' } }, error: null };
  } };
  const prepare = async (id, hash) => { prepared = { id, hash }; return true; };
  const result = await createRecoverySession('captcha', 'gate', auth, async () => true, prepare, async (userId, id) => {
    assert.equal(userId, requester); assert.equal(id, prepared.id); assert.equal(marker.id, id);
    const hash = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(marker.secret))).toString('hex');
    assert.equal(prepared.hash, hash); return true;
  });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { access_token: 'access', refresh_token: 'refresh' });
  await assert.rejects(createRecoverySession('captcha', 'gate', auth, async () => true, prepare, async () => false), /no verificado/);
  assert.equal((await createRecoverySession('captcha', 'gate', auth, async () => true, async () => false, async () => assert.fail())).status, 429);
  assert.equal((await createRecoverySession('', 'gate', auth, async () => true, prepare, async () => assert.fail())).status, 400);
  const invalid = { signInAnonymously: async () => ({ data: { user: { ...user, is_anonymous: false }, session: { user, access_token: 'a', refresh_token: 'b' } }, error: null }) };
  await assert.rejects(createRecoverySession('captcha', 'gate', invalid, async () => true, prepare, async () => assert.fail()), /autenticación inválida/);
});

test('solicitudes concurrentes no aceptan registros cruzados', async () => {
  const { createRecoverySession } = await import('../supabase/functions/_shared/recovery-session.mjs');
  const ids = []; let ready; const barrier = new Promise(resolve => { ready = resolve; });
  const prepare = async id => { ids.push(id); if (ids.length === 2) ready(); await barrier; return true; };
  const makeAuth = userId => ({ signInAnonymously: async () => ({ data: { user: { id: userId, is_anonymous: true }, session: { user: { id: userId }, access_token: 'a', refresh_token: 'r' } }, error: null }) });
  const alice = crypto.randomUUID(); const bob = crypto.randomUUID();
  const verified = async (user, id) => (user === alice && id === ids[1]) || (user === bob && id === ids[0]);
  const results = await Promise.allSettled([
    createRecoverySession('captcha', 'gate-a', makeAuth(alice), async () => true, prepare, verified),
    createRecoverySession('captcha', 'gate-b', makeAuth(bob), async () => true, prepare, verified),
  ]);
  assert.deepEqual(results.map(r => r.status), ['rejected', 'rejected']);
});

test('CAPTCHA previo se valida antes de reservar y Auth recibe otro token', async () => {
  const { createRecoverySession } = await import('../supabase/functions/_shared/recovery-session.mjs');
  let reservations = 0; let authCalls = 0;
  const auth = { signInAnonymously: async ({ options }) => { authCalls++; assert.equal(options.captchaToken, 'auth'); return { error: { message: 'rechazado' } }; } };
  const prepare = async () => { reservations++; return true; };
  for (const token of ['', 'auth', 'x'.repeat(4097)]) assert.equal((await createRecoverySession('auth', token, auth, async () => true, prepare, async () => true)).status, 400);
  assert.equal((await createRecoverySession('auth', 'gate', auth, async () => false, prepare, async () => true)).status, 400);
  assert.equal(reservations, 0); assert.equal(authCalls, 0);
  assert.equal((await createRecoverySession('auth', 'gate', auth, async () => true, prepare, async () => true)).status, 400);
  assert.equal(reservations, 1); assert.equal(authCalls, 1);
  assert.equal((await createRecoverySession('auth', 'g'.repeat(2280), auth, async () => true, prepare, async () => true)).status, 400);
  assert.equal(reservations, 2); assert.equal(authCalls, 2);
});

test('hCaptcha Siteverify valida sitekey y rechaza respuestas fallidas', async () => {
  const { verifyRecoveryCaptcha } = await import('../supabase/functions/_shared/hcaptcha.mjs');
  const response = data => async (url, options) => {
    assert.equal(url, 'https://api.hcaptcha.com/siteverify');
    assert.equal(options.headers['Content-Type'], 'application/x-www-form-urlencoded');
    const body = new URLSearchParams(options.body);
    assert.equal(body.get('response'), 'token'); assert.equal(body.get('secret'), 'secret'); assert.equal(body.get('sitekey'), 'sitekey');
    return { ok: true, json: async () => data };
  };
  assert.equal(await verifyRecoveryCaptcha('token', 'secret', 'sitekey', response({ success: true })), true);
  assert.equal(await verifyRecoveryCaptcha('token', 'secret', 'sitekey', response({ success: false })), false);
  assert.equal(await verifyRecoveryCaptcha('token', 'secret', 'sitekey', async () => ({ ok: false })), false);
  assert.equal(await verifyRecoveryCaptcha('token', 'secret', 'sitekey', async () => { throw new Error('offline'); }), false);
  assert.equal(await verifyRecoveryCaptcha('token', 'secret', '', async () => assert.fail()), false);
});
