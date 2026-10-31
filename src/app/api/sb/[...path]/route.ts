import { NextResponse } from "next/server";
import { isAuthConfigured, supabaseAnonKey, supabaseUrl } from "@/lib/cloud-env";

export const runtime = "nodejs";
export const maxDuration = 60;

const ALLOWED_PREFIXES = ["auth/v1/", "rest/v1/"] as const;

const FORWARD_REQ_HEADERS = [
  "authorization",
  "apikey",
  "content-type",
  "accept",
  "prefer",
  "x-supabase-api-version",
  "x-client-info",
] as const;

const FORWARD_RES_HEADERS = [
  "content-type",
  "content-length",
  "cache-control",
  "x-supabase-api-version",
  "retry-after",
] as const;

function buildTarget(pathParts: string[], search: string): string | null {
  const base = supabaseUrl().replace(/\/$/, "");
  if (!base) return null;
  if (pathParts.some((p) => !p || p === "." || p === ".." || p.includes("/"))) {
    return null;
  }
  const rawPath = pathParts.join("/");
  if (!ALLOWED_PREFIXES.some((p) => rawPath === p.slice(0, -1) || rawPath.startsWith(p))) {
    return null;
  }
  return `${base}/${rawPath}${search}`;
}

async function proxy(req: Request, pathParts: string[]): Promise<Response> {
  if (!isAuthConfigured()) {
    return NextResponse.json({ message: "Supabase 未配置" }, { status: 503 });
  }

  const url = new URL(req.url);
  const target = buildTarget(pathParts, url.search);
  if (!target) {
    return NextResponse.json({ message: "不允许的代理路径" }, { status: 400 });
  }

  const headers = new Headers();
  for (const name of FORWARD_REQ_HEADERS) {
    const value = req.headers.get(name);
    if (value) headers.set(name, value);
  }
  if (!headers.has("apikey")) {
    headers.set("apikey", supabaseAnonKey());
  }

  const method = req.method.toUpperCase();
  const hasBody = method !== "GET" && method !== "HEAD";
  let body: ArrayBuffer | undefined;
  if (hasBody) {
    body = await req.arrayBuffer();
  }

  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method,
      headers,
      body: hasBody ? body : undefined,
      // Avoid Next/fetch caching auth/rest
      cache: "no-store",
      redirect: "manual",
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "上游连接失败";
    console.error("supabase proxy fetch failed", target, message);
    return NextResponse.json(
      {
        message:
          "服务器连不上 Supabase。若在国内本机开发，请开代理；公网请确认 Netlify 已配置环境变量。",
        error: message,
      },
      { status: 502 },
    );
  }

  const outHeaders = new Headers();
  for (const name of FORWARD_RES_HEADERS) {
    const value = upstream.headers.get(name);
    if (value) outHeaders.set(name, value);
  }

  return new NextResponse(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: outHeaders,
  });
}

type Ctx = { params: Promise<{ path: string[] }> };

export async function GET(req: Request, ctx: Ctx) {
  const { path } = await ctx.params;
  return proxy(req, path);
}

export async function POST(req: Request, ctx: Ctx) {
  const { path } = await ctx.params;
  return proxy(req, path);
}

export async function PUT(req: Request, ctx: Ctx) {
  const { path } = await ctx.params;
  return proxy(req, path);
}

export async function PATCH(req: Request, ctx: Ctx) {
  const { path } = await ctx.params;
  return proxy(req, path);
}

export async function DELETE(req: Request, ctx: Ctx) {
  const { path } = await ctx.params;
  return proxy(req, path);
}

export async function HEAD(req: Request, ctx: Ctx) {
  const { path } = await ctx.params;
  return proxy(req, path);
}

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      Allow: "GET,HEAD,POST,PUT,PATCH,DELETE,OPTIONS",
    },
  });
}
