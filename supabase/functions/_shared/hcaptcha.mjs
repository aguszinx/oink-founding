// Siteverify recibe formulario codificado y verifica la sitekey esperada.
export async function verifyRecoveryCaptcha(token, secret, sitekey, fetcher = fetch) {
  if (typeof token !== 'string' || !token.trim() || token.length > 4096 || !secret || !sitekey) return false;
  try {
    const body = new URLSearchParams({ secret, response: token, sitekey });
    const response = await fetcher('https://api.hcaptcha.com/siteverify', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body, signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return false;
    const result = await response.json();
    return result.success === true;
  } catch { return false; }
}
