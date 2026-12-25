import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

export const ANON_COOKIE = "xs_anon";

function secret() {
  return (
    process.env.ANON_QUOTA_SECRET?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.CLOUDFLARE_API_TOKEN?.trim() ||
    "restart-notes-dev-secret"
  );
}

function mac(value: string) {
  return createHmac("sha256", secret()).update(value).digest("base64url");
}

/** `<uuid>.<signature>` — the signature stops anyone from choosing which counter row they land on. */
export function mintAnonId(): string {
  const id = randomUUID();
  return `${id}.${mac(`anon:${id}`).slice(0, 22)}`;
}

/** The uuid inside a cookie value, or null if it was not minted by this server. */
export function readAnonId(value: string | undefined | null): string | null {
  if (!value) return null;
  const dot = value.lastIndexOf(".");
  if (dot < 1) return null;
  const id = value.slice(0, dot);
  const sig = Buffer.from(value.slice(dot + 1));
  const want = Buffer.from(mac(`anon:${id}`).slice(0, 22));
  if (sig.length !== want.length || !timingSafeEqual(sig, want)) return null;
  return id;
}

/** Counter row name. Opaque, so rows cannot be guessed from an id or an IP address. */
export function counterKey(kind: string, value: string): string {
  return `${kind}:${mac(`${kind}:${value}`).slice(0, 32)}`;
}

export function clientIp(headers: Headers): string {
  return (
    headers.get("x-nf-client-connection-ip")?.trim() ||
    headers.get("x-real-ip")?.trim() ||
    headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}

export function dayStamp(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}
