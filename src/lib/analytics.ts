import { supabase } from './supabase';

/**
 * Fire-and-forget product analytics into public.app_events (see
 * supabase/migrations/20261216000000_app_events.sql). Privacy: only the enumerated
 * event names and the small typed property values passed by callers are stored —
 * never emails, names, file names, song titles, or payment details. Properties are
 * additionally capped by a DB check constraint (< 2 KB).
 * Silently does nothing when signed out or on any failure; never throws, never blocks UI.
 */
export type AnalyticsProperties = Record<string, string | number | boolean | null>;

export function trackEvent(event: string, properties: AnalyticsProperties = {}): void {
  void (async () => {
    try {
      const { data } = await supabase.auth.getSession();
      const userId = data?.session?.user?.id;
      if (!userId) return;
      await supabase.from('app_events').insert({ user_id: userId, event, properties });
    } catch {
      // Analytics must never affect the user experience.
    }
  })();
}
