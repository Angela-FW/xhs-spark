"use client";

import { LOGIN_REQUIRED } from "@/lib/free-quota";

export const LOGIN_REQUIRED_EVENT = "restart-login-required";

/** The free quota is used up; the user has to sign in to continue. */
export class LoginRequiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LoginRequiredError";
  }
}

/**
 * `fetch` for the AI routes. When the server says the free quota is gone it opens the
 * login dialog (unless `promptLogin` is false, for background calls) and throws LoginRequiredError.
 */
export async function aiFetch(
  input: string,
  init?: RequestInit,
  options: { promptLogin?: boolean } = {},
): Promise<Response> {
  const res = await fetch(input, init);
  if (res.status !== 401) return res;
  const data = (await res.clone().json().catch(() => null)) as { code?: string; error?: string } | null;
  if (data?.code !== LOGIN_REQUIRED) return res;
  if (options.promptLogin !== false && typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(LOGIN_REQUIRED_EVENT, { detail: data.error }));
  }
  throw new LoginRequiredError(data.error || "免费次数已用完，请登录后继续。");
}
