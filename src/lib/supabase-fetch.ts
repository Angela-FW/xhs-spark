import { supabaseUrl } from "@/lib/cloud-env";

/** Browser calls same-origin `/api/sb/*`; the server forwards to Supabase. */
export const SUPABASE_PROXY_PREFIX = "/api/sb";

export function toSupabaseProxyUrl(absoluteUrl: string): string {
  const base = supabaseUrl().replace(/\/$/, "");
  if (!base) return absoluteUrl;
  if (absoluteUrl.startsWith(base)) {
    return `${SUPABASE_PROXY_PREFIX}${absoluteUrl.slice(base.length)}`;
  }
  return absoluteUrl;
}

/** Fetch that rewrites Supabase absolute URLs to the site proxy. */
export function supabaseProxiedFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  if (typeof input === "string") {
    return fetch(toSupabaseProxyUrl(input), init);
  }
  if (input instanceof URL) {
    return fetch(toSupabaseProxyUrl(input.href), init);
  }
  const rewritten = toSupabaseProxyUrl(input.url);
  if (rewritten === input.url) {
    return fetch(input, init);
  }
  return fetch(new Request(rewritten, input), init);
}
