// La autorización solo se usa una vez y el registro se crea dentro de Auth.
export async function createRecoverySession(captchaToken, gateToken, auth, verifyGate, prepare, registered) {
  if (typeof captchaToken !== 'string' || !captchaToken.trim() || captchaToken.length > 4096) {
    return { status: 400, body: { error: 'Se requiere la verificación de seguridad.' } };
  }
  if (typeof gateToken !== 'string' || !gateToken.trim() || gateToken.length > 4096 || gateToken === captchaToken) return { status: 400, body: { error: 'Se requiere la verificación de seguridad.' } };
  if (!await verifyGate(gateToken)) return { status: 400, body: { error: 'No se pudo validar la verificación de seguridad.' } };
  const gateHashBytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(gateToken)));
  const gateHash = Array.from(gateHashBytes, b => b.toString(16).padStart(2, '0')).join('');
  const id = crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const secret = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret)));
  const tokenHash = Array.from(hash, b => b.toString(16).padStart(2, '0')).join('');
  if (!await prepare(id, tokenHash, gateHash)) return { status: 429, body: { error: 'Demasiados intentos. Volvé a intentarlo más tarde.' } };
  const { data, error } = await auth.signInAnonymously({ options: { captchaToken, data: { oink_recovery_registration: { id, secret } } } });
  if (error) return { status: 400, body: { error: 'No se pudo iniciar la sesión.' } };
  if (!data.user?.id || !data.user.is_anonymous || !data.session?.access_token || !data.session?.refresh_token || data.session.user?.id !== data.user.id) {
    throw new Error('Respuesta de autenticación inválida');
  }
  if (!await registered(data.user.id, id)) throw new Error('Registro de recuperación no verificado');
  return { status: 200, body: { access_token: data.session.access_token, refresh_token: data.session.refresh_token } };
}
