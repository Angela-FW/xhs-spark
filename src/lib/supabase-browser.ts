"use client";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { isAuthConfigured, supabaseAnonKey, supabaseUrl } from "@/lib/cloud-env";
import { supabaseProxiedFetch } from "@/lib/supabase-fetch";

let browserClient: SupabaseClient | null = null;

export function getSupabaseBrowser(): SupabaseClient | null {
  if (!isAuthConfigured()) return null;
  if (!browserClient) {
    browserClient = createClient(supabaseUrl(), supabaseAnonKey(), {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
      // Browser never talks to *.supabase.co directly (blocked on some CN networks).
      // Auth + REST go through /api/sb on this site; realtime websockets cannot.
      global: {
        fetch: supabaseProxiedFetch,
      },
      realtime: {
        // Prevent websocket attempts to supabase.co
        params: { eventsPerSecond: 0 },
      },
    });
  }
  return browserClient;
}
