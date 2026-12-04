import { defineConfig, loadEnv } from 'vite';

// Optional development-only same-origin proxy; production never uses this.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const target = env.OINK_DEV_SUPABASE_URL;
  if (!target) return {};
  const parsed = new URL(target);
  if (parsed.protocol !== 'https:' || !parsed.hostname.endsWith('.supabase.co') || parsed.pathname !== '/') {
    throw new Error('OINK_DEV_SUPABASE_URL must be an HTTPS Supabase project origin');
  }
  return { server: { host: '127.0.0.1', proxy: {
    '/functions/v1': { target: parsed.origin, changeOrigin: true },
    '/auth/v1': { target: parsed.origin, changeOrigin: true },
  } } };
});
