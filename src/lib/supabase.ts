import { createClient, SupabaseClient } from '@supabase/supabase-js';

const rawSupabaseUrl: string = import.meta.env.VITE_SUPABASE_URL || '';
const supabaseUrl: string = rawSupabaseUrl.replace(/\/+$/, '');
const supabaseAnonKey: string =
  import.meta.env.VITE_SUPABASE_ANON_KEY ||
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  '';

if (!supabaseUrl || !supabaseAnonKey) {
  console.error(
    '[Supabase] Missing environment variables: VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY / VITE_SUPABASE_PUBLISHABLE_KEY. Authentication features require these to be defined.'
  );
}

// Provide valid-format fallback strings so initialization does not throw if env vars are not yet configured
const safeUrl = supabaseUrl || 'https://placeholder.supabase.co';
const safeKey = supabaseAnonKey || 'placeholder-anon-key';

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

/**
 * Local preview mode (dev only, set VITE_LOCAL_TEST_MODE=true when starting
 * the local dev server): the app runs against the backend's env-gated local
 * test mode (in-memory jobs, local MIDI storage) with a fake local session.
 * Never set in production builds; the backend additionally refuses local
 * mode under NODE_ENV=production.
 */
export const isLocalTestMode = import.meta.env.VITE_LOCAL_TEST_MODE === 'true';

export const supabase: SupabaseClient = createClient(safeUrl, safeKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});
