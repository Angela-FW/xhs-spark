"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Session, User } from "@supabase/supabase-js";
import { isAuthConfigured } from "@/lib/cloud-env";
import { getSupabaseBrowser } from "@/lib/supabase-browser";
import dynamic from "next/dynamic";

const AuthModal = dynamic(
  () => import("@/components/auth-modal").then((m) => m.AuthModal),
  { ssr: false },
);
import { LOGIN_REQUIRED_EVENT } from "@/lib/ai-fetch";
import { freeLimitMessage } from "@/lib/free-quota";
import { withAuthHeaders } from "@/lib/auth-fetch";

type AuthApi = {
  ready: boolean;
  authEnabled: boolean;
  user: User | null;
  session: Session | null;
  /** Before AI「生成」：未登录且免费次数已用完时弹登录。次数由服务端记，这里只查不扣。 */
  requireAuth: () => Promise<boolean>;
  openAuth: (mode?: "login" | "register") => void;
  signOut: () => Promise<void>;
};

const AuthCtx = createContext<AuthApi | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const authEnabled = isAuthConfigured();
  const [ready, setReady] = useState(!authEnabled);
  const [session, setSession] = useState<Session | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<"login" | "register">("login");
  const [quotaMessage, setQuotaMessage] = useState<string | null>(null);
  const pendingRef = useRef<((ok: boolean) => void) | null>(null);

  useEffect(() => {
    if (!authEnabled) return;
    const sb = getSupabaseBrowser();
    if (!sb) {
      setReady(true);
      return;
    }
    let cancelled = false;
    const failSafe = window.setTimeout(() => {
      if (cancelled) return;
      setReady(true);
    }, 2500);
    sb.auth
      .getSession()
      .then(({ data }) => {
        if (cancelled) return;
        setSession(data.session);
        setReady(true);
      })
      .catch((err) => {
        console.error("getSession failed", err);
        if (!cancelled) setReady(true);
      })
      .finally(() => {
        window.clearTimeout(failSafe);
      });
    const { data: sub } = sb.auth.onAuthStateChange((_event, next) => {
      setSession(next);
    });
    return () => {
      cancelled = true;
      window.clearTimeout(failSafe);
      sub.subscription.unsubscribe();
    };
  }, [authEnabled]);

  const resolvePending = useCallback((ok: boolean) => {
    pendingRef.current?.(ok);
    pendingRef.current = null;
  }, []);

  const openAuth = useCallback((mode: "login" | "register" = "login") => {
    setQuotaMessage(null);
    setModalMode(mode);
    setModalOpen(true);
  }, []);

  const requireAuth = useCallback((): Promise<boolean> => {
    if (!authEnabled) return Promise.resolve(true);
    if (session?.user) return Promise.resolve(true);
    // Local `next dev`：不挡生成，方便继续测，不必先注册。
    if (process.env.NODE_ENV !== "production") {
      return Promise.resolve(true);
    }
    return (async () => {
      try {
        const res = await fetch("/api/ai-quota", {
          cache: "no-store",
          headers: await withAuthHeaders(),
        });
        const data = (await res.json()) as { unlimited?: boolean; remaining?: number };
        if (data.unlimited || (data.remaining ?? 1) > 0) return true;
      } catch {
        // Can't tell: let the server decide when the generate call arrives.
        return true;
      }
      return new Promise<boolean>((resolve) => {
        pendingRef.current = resolve;
        setQuotaMessage(freeLimitMessage());
        setModalMode("register");
        setModalOpen(true);
      });
    })();
  }, [authEnabled, session?.user]);

  // The server refused an AI call because the free quota is used up.
  useEffect(() => {
    const show = (event: Event) => {
      setQuotaMessage((event as CustomEvent<string>).detail || freeLimitMessage());
      setModalMode("register");
      setModalOpen(true);
    };
    window.addEventListener(LOGIN_REQUIRED_EVENT, show);
    return () => window.removeEventListener(LOGIN_REQUIRED_EVENT, show);
  }, []);

  const signOut = useCallback(async () => {
    const sb = getSupabaseBrowser();
    if (sb) await sb.auth.signOut();
    setSession(null);
  }, []);

  const api = useMemo<AuthApi>(
    () => ({
      ready,
      authEnabled,
      user: session?.user ?? null,
      session,
      requireAuth,
      openAuth,
      signOut,
    }),
    [ready, authEnabled, session, requireAuth, openAuth, signOut],
  );

  return (
    <AuthCtx.Provider value={api}>
      {children}
      <AuthModal
        open={modalOpen}
        mode={modalMode}
        quotaMessage={quotaMessage}
        onModeChange={setModalMode}
        onClose={() => {
          setModalOpen(false);
          resolvePending(false);
        }}
        onSuccess={() => {
          setModalOpen(false);
          resolvePending(true);
        }}
      />
    </AuthCtx.Provider>
  );
}

export function useAuth(): AuthApi {
  const ctx = useContext(AuthCtx);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
