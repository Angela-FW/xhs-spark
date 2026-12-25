import { createClient, type User } from "@supabase/supabase-js";
import { takeAnonymousQuota, type QuotaMode } from "@/lib/ai-quota";
import {
  isAuthConfigured,
  supabaseAnonKey,
  supabaseUrl,
} from "@/lib/cloud-env";

export async function getUserFromRequest(
  req: Request,
): Promise<User | null> {
  if (!isAuthConfigured()) return null;
  const header = req.headers.get("authorization") || "";
  const match = /^Bearer\s+(.+)$/i.exec(header);
  const token = match?.[1]?.trim();
  if (!token) return null;

  const supabase = createClient(supabaseUrl(), supabaseAnonKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user) return null;
  return data.user;
}

/** Local `next dev` is never metered (the browser skips its login prompt too), unless asked to. */
export function quotaEnforced(): boolean {
  return process.env.NODE_ENV === "production" || process.env.ENFORCE_AI_QUOTA === "1";
}

/**
 * AI routes allow anonymous use within a free quota; logged-in users are not metered.
 * `counted` spends one of the user's free generations (call `release` if the work failed),
 * `light` only applies a per-network daily cap, `none` skips metering.
 */
export async function requireUserForAi(
  req: Request,
  options: { quota?: QuotaMode } = {},
): Promise<
  | { ok: true; user: User | null; release: () => Promise<void> }
  | { ok: false; response: Response }
> {
  const nothing = async () => {};
  if (!isAuthConfigured()) return { ok: true, user: null, release: nothing };
  const user = await getUserFromRequest(req);
  if (user || !quotaEnforced()) return { ok: true, user, release: nothing };
  const taken = await takeAnonymousQuota(req, options.quota ?? "light");
  if (!taken.ok) return taken;
  return { ok: true, user: null, release: taken.release };
}
