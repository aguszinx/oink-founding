import { paymentAddress, verifyCip8 } from './cip8.mjs';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const bytesToHex = bytes => Array.from(bytes, x => x.toString(16).padStart(2, '0')).join('');
export async function recoveryAction(input, store, origin, requesterId, sessionId) {
  if (!uuid.test(requesterId) || !uuid.test(sessionId)) return { status: 401, body: { error: 'Se requiere una sesión válida' } };
  if (!input || !uuid.test(input.projectId)) return { status: 400, body: { error: 'Solicitud inválida' } };
  if (input.action === 'challenge') {
    if (!await store.reserveIssue(requesterId)) return { status: 429, body: { error: 'Demasiadas solicitudes. Esperá un minuto.' } };
    const project = await store.project(input.projectId);
    if (!project) return { status: 404, body: { error: 'Proyecto no encontrado' } };
    try { paymentAddress(project.receiving_address); } catch { return { status: 400, body: { error: 'Dirección no admitida' } }; }
    const nonce = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
    const expiresAt = new Date(Date.now() + 5 * 60_000).toISOString();
    const message = `Oink Founding\nAcción: recuperar edición\nRed: cardano-preprod\nProyecto: ${input.projectId}\nDirección: ${project.receiving_address}\nNonce: ${nonce}\nVence: ${expiresAt}`;
    const challengeId = crypto.randomUUID();
    const created = await store.create({ id: challengeId, project_id: input.projectId, requester_user_id: requesterId, requester_session_id: sessionId, credential_version: project.credential_version, challenge: message, expires_at: expiresAt });
    if (!created) return { status: 409, body: { error: 'El proyecto cambió. Volvé a intentarlo.' } };
    return { status: 200, body: { challengeId: created.id, message: created.challenge, expiresAt: created.expires_at, address: project.receiving_address } };
  }
  if (input.action !== 'verify' || !uuid.test(input.challengeId) || !input.proof || typeof input.proof !== 'object') return { status: 400, body: { error: 'Solicitud inválida' } };
  if (!await store.reserveVerification(requesterId)) return { status: 429, body: { error: 'Demasiados intentos. Esperá un minuto.' } };
  const challenge = await store.challenge(input.challengeId, input.projectId, requesterId, sessionId);
  if (!challenge || challenge.requester_user_id !== requesterId || challenge.requester_session_id !== sessionId || challenge.consumed_at || Date.parse(challenge.expires_at) <= Date.now()) return { status: 400, body: { error: 'Desafío inválido o vencido' } };
  const project = await store.project(input.projectId);
  if (!project || String(project.credential_version) !== String(challenge.credential_version) || !verifyCip8(project.receiving_address, challenge.challenge, input.proof)) return { status: 400, body: { error: 'No se pudo verificar la firma' } };
  const token = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)));
  const accepted = await store.consume(challenge, requesterId, sessionId, project.receiving_address, `\\x${bytesToHex(hash)}`);
  if (!accepted) return { status: 409, body: { error: 'Desafío utilizado, vencido o reemplazado' } };
  return { status: 200, body: { editUrl: `${origin}/editar/${input.projectId}#${token}` } };
}
