// Se solicitan dos tokens independientes solo cuando no existe una sesión.
export async function ensureRecoverySession(supabase, getCaptchaToken) {
  const { data: current, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  if (!current.session) {
    if (typeof getCaptchaToken !== 'function') throw new Error('Se necesita la verificación de seguridad para iniciar la recuperación.');
    const tokens = await getCaptchaToken();
    const captchaToken = tokens?.authToken;
    const gateToken = tokens?.gateToken;
    if (typeof captchaToken !== 'string' || !captchaToken.trim() || typeof gateToken !== 'string' || !gateToken.trim() || captchaToken === gateToken) throw new Error('No se completó la verificación de seguridad.');
    const { data, error } = await supabase.functions.invoke('recovery-session', { body: { captchaToken, gateToken } });
    if (error) throw error;
    if (!data?.access_token || !data?.refresh_token) throw new Error('No se pudo iniciar la sesión de recuperación.');
    const { error: setSessionError } = await supabase.auth.setSession({ access_token: data.access_token, refresh_token: data.refresh_token });
    if (setSessionError) throw setSessionError;
  }
}

export async function recoverEditRequest(supabase, input, getCaptchaToken) {
  await ensureRecoverySession(supabase, getCaptchaToken);
  const { data, error } = await supabase.functions.invoke('recover-edit', { body: input });
  if (error) throw error;
  return data;
}
