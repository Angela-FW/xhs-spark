import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import {
  ANON_COOKIE, clientIp, counterKey, dayStamp, mintAnonId, readAnonId,
} from "@/lib/anon-id";
import { supabaseAnonKey, supabaseUrl } from "@/lib/cloud-env";
import {
  FREE_GENERATE_LIMIT, IP_DAILY_COUNTED_LIMIT, IP_DAILY_LIGHT_LIMIT,
  LOGIN_REQUIRED, freeLimitMessage,
} from "@/lib/free-quota";

/** counted: one of the user's free generations. light: only the per-network daily cap. none: not metered. */
export type QuotaMode = "counted" | "light" | "none";

export type QuotaResult =
  | { ok: true; release: () => Promise<void> }
  | { ok: false; response: Response };

const noRelease = async () => {};

/** Counters are written with the service role key when the site has one, else the public key via security-definer functions. */
function counters(): SupabaseClient {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || supabaseAnonKey();
  return createClient(supabaseUrl(), key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function consume(db: SupabaseClient, key: string, limit: number): Promise<boolean> {
  const { data, error } = await db.rpc("consume_ai_quota", { p_key: key, p_limit: limit });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  return Boolean(row?.allowed);
}

async function give(db: SupabaseClient, key: string) {
  const { error } = await db.rpc("release_ai_quota", { p_key: key });
  if (error) console.error("release_ai_quota failed", error.message);
}

function loginRequired(message: string) {
  return Response.json({ error: message, code: LOGIN_REQUIRED }, { status: 401 });
}

/** Cookie of this browser, minted (and set) on first use when asked to. */
async function browserKey(mint: boolean): Promise<string | null> {
  const store = await cookies();
  let id = readAnonId(store.get(ANON_COOKIE)?.value);
  if (!id && mint) {
    const value = mintAnonId();
    id = readAnonId(value);
    store.set(ANON_COOKIE, value, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
    });
  }
  return id ? counterKey("anon", id) : null;
}

/**
 * Take one use for an anonymous caller. Logged-in users never come through here.
 * A storage failure lets the request through: a broken counter should not take the site down.
 */
export async function takeAnonymousQuota(req: Request, mode: QuotaMode): Promise<QuotaResult> {
  if (mode === "none") return { ok: true, release: noRelease };
  try {
    const db = counters();
    const ip = clientIp(req.headers);
    if (mode === "light") {
      const ok = await consume(db, counterKey("ip-light", `${dayStamp()}:${ip}`), IP_DAILY_LIGHT_LIMIT);
      return ok
        ? { ok: true, release: noRelease }
        : { ok: false, response: loginRequired("今天用得有点多，登录后可继续使用。") };
    }
    const mine = (await browserKey(true))!;
    if (!(await consume(db, mine, FREE_GENERATE_LIMIT))) {
      return { ok: false, response: loginRequired(freeLimitMessage()) };
    }
    const network = counterKey("ip-counted", `${dayStamp()}:${ip}`);
    if (!(await consume(db, network, IP_DAILY_COUNTED_LIMIT))) {
      await give(db, mine);
      return { ok: false, response: loginRequired("这个网络今天的免费次数已用完，登录或注册后可继续使用。") };
    }
    return {
      ok: true,
      release: async () => {
        await give(db, mine);
        await give(db, network);
      },
    };
  } catch (err) {
    console.error("AI quota unavailable, allowing request", err instanceof Error ? err.message : err);
    return { ok: true, release: noRelease };
  }
}

/** Free uses this browser has left. Does not take one, and does not set a cookie. */
export async function anonymousRemaining(): Promise<number> {
  const key = await browserKey(false);
  if (!key) return FREE_GENERATE_LIMIT;
  const { data, error } = await counters().rpc("peek_ai_quota", { p_key: key });
  if (error) throw error;
  return Math.max(0, FREE_GENERATE_LIMIT - Number(data ?? 0));
}
