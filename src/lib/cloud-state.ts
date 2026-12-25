"use client";

import type { AppState } from "@/lib/store";
import { supabaseAnonKey, supabaseUrl } from "@/lib/cloud-env";
import { getSupabaseBrowser } from "@/lib/supabase-browser";
import { toSupabaseProxyUrl } from "@/lib/supabase-fetch";

type CloudFlushFn = (state?: AppState) => Promise<boolean>;

let cloudFlushFn: CloudFlushFn | null = null;

export function registerPlannerCloudFlush(fn: CloudFlushFn | null) {
  cloudFlushFn = fn;
}

/** Push current (or given) planner state to the cloud immediately. Resolves false when the cloud copy is not up to date. */
export function flushPlannerCloud(state?: AppState): Promise<boolean> {
  return cloudFlushFn?.(state) ?? Promise.resolve(true);
}

export function cloudErrorMessage(err: unknown, action: string): string {
  let raw =
    err instanceof Error
      ? err.message
      : err && typeof err === "object" && "message" in err
        ? String((err as { message: unknown }).message)
        : String(err);
  try {
    const parsed = JSON.parse(raw) as { message?: string; error?: string };
    raw = parsed.message || parsed.error || raw;
  } catch {
    /* not json */
  }
  if (/未登录/.test(raw)) return "登录状态丢失，请退出后重新登录。";
  if (/JWT|expired|invalid token|Auth session missing/i.test(raw)) {
    return "登录已过期，请退出后重新登录。";
  }
  if (/relation .* does not exist|schema cache|Could not find the table/i.test(raw)) {
    return "云端还没有笔记表，需要在 Supabase 执行 schema.sql。";
  }
  if (/row-level security|RLS|permission denied|42501/i.test(raw)) {
    return "云端权限不足，请在 SQL Editor 执行 supabase/migration-fix-rls.sql。";
  }
  if (/Failed to fetch|NetworkError|Load failed|network|连不上 Supabase/i.test(raw)) {
    return "网络连不上云端，请检查网络后刷新。公网站点需重新部署后才走中转。";
  }
  const clipped = raw.replace(/\s+/g, " ").slice(0, 72);
  return `${action}失败：${clipped || "未知错误"}`;
}

async function resolveAccessToken(explicit?: string): Promise<string> {
  if (explicit) return explicit;
  const sb = getSupabaseBrowser();
  if (!sb) throw new Error("云端未配置");
  const { data, error } = await sb.auth.getSession();
  if (error) throw new Error(error.message);
  const token = data.session?.access_token;
  if (!token) throw new Error("未登录");
  return token;
}

export async function fetchCloudState(
  userId: string,
  accessToken?: string,
): Promise<{ data: AppState; updatedAt: string } | null> {
  const token = await resolveAccessToken(accessToken);
  const url = toSupabaseProxyUrl(
    `${supabaseUrl().replace(/\/$/, "")}/rest/v1/planner_state?user_id=eq.${encodeURIComponent(userId)}&select=data,updated_at`,
  );
  const res = await fetch(url, {
    headers: {
      apikey: supabaseAnonKey(),
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(text || `拉取失败 ${res.status}`);
  }
  const rows = (await res.json()) as
    | { data?: AppState; updated_at?: string }[]
    | { data?: AppState; updated_at?: string }
    | null;
  const row = Array.isArray(rows) ? rows[0] : rows;
  if (!row?.data) return null;
  return {
    data: row.data,
    updatedAt: row.updated_at as string,
  };
}

export async function fetchCloudStateWithRetry(
  userId: string,
  accessToken?: string,
  attempts = 2,
): Promise<{ data: AppState; updatedAt: string } | null> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fetchCloudState(userId, accessToken);
    } catch (err) {
      lastErr = err;
      await new Promise((resolve) => window.setTimeout(resolve, 400 * (i + 1)));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("cloud pull failed");
}

async function fetchCloudUpdatedAt(userId: string, accessToken?: string): Promise<string> {
  const token = await resolveAccessToken(accessToken);
  const url = toSupabaseProxyUrl(
    `${supabaseUrl().replace(/\/$/, "")}/rest/v1/planner_state?user_id=eq.${encodeURIComponent(userId)}&select=updated_at`,
  );
  const res = await fetch(url, {
    headers: {
      apikey: supabaseAnonKey(),
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`检查更新失败 ${res.status}`);
  const rows = (await res.json()) as { updated_at?: string }[] | null;
  return rows?.[0]?.updated_at ?? "";
}

const CHANGE_CHECK_MS = 4000;

/**
 * Realtime needs a direct wss:// to Supabase, which the HTTP proxy can't carry.
 * Instead poll only `updated_at` while the page is visible, and call `onChange`
 * when another device saved. `knownAt` is this device's own last save, so its
 * own uploads don't trigger a pull.
 */
export function subscribePlannerState(
  userId: string,
  onChange: () => void,
  opts: { getToken?: () => string | undefined; knownAt?: () => string } = {},
): () => void {
  let last = "";
  let checking = false;
  let stopped = false;
  const check = async () => {
    if (stopped || checking || document.visibilityState !== "visible") return;
    checking = true;
    try {
      const remoteAt = await fetchCloudUpdatedAt(userId, opts.getToken?.());
      if (stopped || !remoteAt) return;
      const changed = last && remoteAt !== last && remoteAt !== opts.knownAt?.();
      last = remoteAt;
      if (changed) onChange();
    } catch {
      /* next tick retries; the slower full poll is the fallback */
    } finally {
      checking = false;
    }
  };
  void check();
  const id = window.setInterval(check, CHANGE_CHECK_MS);
  return () => {
    stopped = true;
    window.clearInterval(id);
  };
}

export async function saveCloudState(
  userId: string,
  state: AppState,
  accessToken?: string,
): Promise<string> {
  const token = await resolveAccessToken(accessToken);
  const updatedAt = new Date().toISOString();
  const row = {
    user_id: userId,
    data: state,
    updated_at: updatedAt,
  };
  const payload = JSON.stringify(row);
  const hidden =
    typeof document !== "undefined" && document.visibilityState === "hidden";
  const endpoint = toSupabaseProxyUrl(
    `${supabaseUrl().replace(/\/$/, "")}/rest/v1/planner_state?on_conflict=user_id`,
  );
  const headers = {
    apikey: supabaseAnonKey(),
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    Prefer: "resolution=merge-duplicates,return=minimal",
  };

  if (hidden && payload.length < 60_000) {
    const res = await fetch(endpoint, {
      method: "POST",
      keepalive: true,
      headers,
      body: payload,
    });
    if (res.ok) return updatedAt;
  }

  let lastErr: unknown;
  for (let i = 0; i < 3; i++) {
    const res = await fetch(endpoint, {
      method: "POST",
      headers,
      body: payload,
    });
    if (res.ok) return updatedAt;
    lastErr = new Error((await res.text().catch(() => "")) || `保存失败 ${res.status}`);
    await new Promise((resolve) => window.setTimeout(resolve, 300 * (i + 1)));
  }
  throw lastErr instanceof Error ? lastErr : new Error("云端保存失败");
}
