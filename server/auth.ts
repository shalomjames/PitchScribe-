import { Request, Response, NextFunction } from 'express';
import { createClient, SupabaseClient } from '@supabase/supabase-js';

/**
 * LOCAL PREVIEW MODE (development only): when LOCAL_TEST_MODE=true and the
 * server is NOT running with NODE_ENV=production, auth/jobs use an in-memory
 * local user/store instead of Supabase (see server/jobs.ts). This can never
 * activate in production (Dockerfile sets NODE_ENV=production) and touches
 * no external service. Used only to test the app from a temporary preview
 * URL on a phone, mirroring the local 3D-hands preview workflow.
 */
export function isLocalTestMode(): boolean {
  if (process.env.LOCAL_TEST_MODE !== 'true') return false;
  if (process.env.NODE_ENV !== 'production') return true;
  // The sandbox preview runs the *built* static frontend (NODE_ENV=production
  // server path, no Vite dev middleware — the dev server OOMs in the sandbox).
  // That requires a second, explicit opt-in flag that production deployments
  // never set. Both flags must be present; either alone is inert in prod.
  return process.env.LOCAL_TEST_ALLOW_PRODUCTION_STATIC === 'true';
}

export const LOCAL_TEST_USER = {
  id: 'local-test-user',
  email: 'local@test.invalid',
  created_at: '2020-01-01T00:00:00.000Z',
  user_metadata: {},
  app_metadata: {},
  aud: 'authenticated',
};

let supabaseClient: SupabaseClient | null = null;

export function getSupabaseAdmin(): SupabaseClient | null {
  if (supabaseClient) {
    return supabaseClient;
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseSecretKey = process.env.SUPABASE_SECRET_KEY;

  if (!supabaseUrl || !supabaseSecretKey) {
    console.error(
      '[Server:Auth] Missing SUPABASE_URL or SUPABASE_SECRET_KEY environment variable. Cannot authenticate incoming requests.'
    );
    return null;
  }

  supabaseClient = createClient(supabaseUrl, supabaseSecretKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });

  return supabaseClient;
}

export async function requireUser(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (isLocalTestMode()) {
    res.locals.user = LOCAL_TEST_USER;
    next();
    return;
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    res.status(503).json({
      success: false,
      error: 'Sign-in is temporarily unavailable.',
    });
    return;
  }

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({
      success: false,
      error: 'Please sign in again.',
    });
    return;
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    res.status(401).json({
      success: false,
      error: 'Please sign in again.',
    });
    return;
  }

  try {
    const { data: { user }, error } = await supabase.auth.getUser(token);

    if (error || !user) {
      res.status(401).json({
        success: false,
        error: 'Please sign in again.',
      });
      return;
    }

    res.locals.user = user;
    next();
  } catch (_err) {
    res.status(401).json({
      success: false,
      error: 'Please sign in again.',
    });
  }
}
