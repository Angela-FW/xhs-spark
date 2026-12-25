"use client";

import { useEffect, useRef, useState } from "react";
import { getSupabaseBrowser } from "@/lib/supabase-browser";
import { CoverKeysForm } from "@/components/cover-keys-form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Props = {
  open: boolean;
  mode: "login" | "register";
  onModeChange: (mode: "login" | "register") => void;
  onClose: () => void;
  onSuccess: () => void;
  /** Set when the free quota ran out; null when the user opened the dialog themselves. */
  quotaMessage?: string | null;
};

/** Stop the page underneath from scrolling while the keyboard tries to reveal the focused field. */
function lockPageScroll() {
  const body = document.body;
  const scrollY = window.scrollY;
  const prev = {
    position: body.style.position,
    top: body.style.top,
    left: body.style.left,
    right: body.style.right,
    width: body.style.width,
    overflow: body.style.overflow,
  };
  body.style.position = "fixed";
  body.style.top = `-${scrollY}px`;
  body.style.left = "0";
  body.style.right = "0";
  body.style.width = "100%";
  body.style.overflow = "hidden";
  return () => {
    body.style.position = prev.position;
    body.style.top = prev.top;
    body.style.left = prev.left;
    body.style.right = prev.right;
    body.style.width = prev.width;
    body.style.overflow = prev.overflow;
    window.scrollTo(0, scrollY);
  };
}

/** Pin the backdrop to the visible viewport (above the software keyboard). */
function placeAboveKeyboard(overlay: HTMLElement) {
  const vv = window.visualViewport;
  if (!vv) {
    overlay.style.transform = "";
    overlay.style.height = "100dvh";
    return;
  }
  overlay.style.transform =
    vv.offsetTop > 0 ? `translateY(${vv.offsetTop}px)` : "";
  overlay.style.height = `${vv.height}px`;
}

function scrollFieldIntoSheet(field: HTMLElement, sheet: HTMLElement) {
  const margin = 12;
  const sheetRect = sheet.getBoundingClientRect();
  const fieldRect = field.getBoundingClientRect();
  const submit = sheet.querySelector<HTMLElement>("button[type='submit']");
  const submitRect = submit?.getBoundingClientRect();
  const clusterTop = fieldRect.top;
  const clusterBottom = submitRect
    ? Math.max(fieldRect.bottom, submitRect.bottom)
    : fieldRect.bottom;
  const visible = sheetRect.height - margin * 2;
  const top = clusterBottom - clusterTop <= visible ? clusterTop : fieldRect.top;
  const bottom =
    clusterBottom - clusterTop <= visible ? clusterBottom : fieldRect.bottom;
  const below = bottom - (sheetRect.bottom - margin);
  const above = sheetRect.top + margin - top;
  if (below > 1) sheet.scrollTop += below;
  else if (above > 1) sheet.scrollTop -= above;
}

export function AuthModal({
  open,
  mode,
  onModeChange,
  onClose,
  onSuccess,
  quotaMessage,
}: Props) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [showKeys, setShowKeys] = useState(false);
  const overlayRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const overlay = overlayRef.current;
    const vv = window.visualViewport;
    let frame = 0;
    const timers = new Set<number>();
    const unlock = lockPageScroll();
    const update = () => {
      if (overlay) placeAboveKeyboard(overlay);
    };
    const onChange = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    };
    const remeasureSoon = () => {
      onChange();
      for (const delay of [50, 150, 320]) {
        const id = window.setTimeout(onChange, delay);
        timers.add(id);
      }
    };
    update();
    vv?.addEventListener("resize", onChange);
    vv?.addEventListener("scroll", onChange);
    window.addEventListener("resize", onChange);
    window.addEventListener("orientationchange", onChange);
    overlay?.addEventListener("focusin", remeasureSoon);
    overlay?.addEventListener("focusout", remeasureSoon);
    return () => {
      cancelAnimationFrame(frame);
      for (const id of timers) window.clearTimeout(id);
      vv?.removeEventListener("resize", onChange);
      vv?.removeEventListener("scroll", onChange);
      window.removeEventListener("resize", onChange);
      window.removeEventListener("orientationchange", onChange);
      overlay?.removeEventListener("focusin", remeasureSoon);
      overlay?.removeEventListener("focusout", remeasureSoon);
      if (overlay) {
        overlay.style.transform = "";
        overlay.style.height = "";
      }
      unlock();
    };
  }, [open]);

  function revealFocusedField(field: HTMLElement) {
    const sheet = sheetRef.current;
    if (!sheet) return;
    const run = () => {
      if (!sheet.isConnected) return;
      scrollFieldIntoSheet(field, sheet);
    };
    run();
    window.setTimeout(run, 80);
    window.setTimeout(run, 320);
  }

  if (!open) return null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    const sb = getSupabaseBrowser();
    if (!sb) {
      setError("未配置登录服务（缺少 NEXT_PUBLIC_SUPABASE_URL / ANON_KEY）");
      return;
    }
    if (!email.trim() || password.length < 6) {
      setError("请填写邮箱，密码至少 6 位");
      return;
    }
    setBusy(true);
    try {
      if (mode === "login") {
        const { error: err } = await sb.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (err) throw err;
        onSuccess();
      } else {
        const { data, error: err } = await sb.auth.signUp({
          email: email.trim(),
          password,
        });
        if (err) throw err;
        if (data.session) {
          onSuccess();
        } else {
          setInfo("注册成功。若开启了邮箱验证，请先去邮箱点确认，再回来登录。");
          onModeChange("login");
        }
      }
    } catch (err) {
      const raw = err instanceof Error ? err.message : "操作失败";
      if (/Failed to fetch|NetworkError|Load failed|network|502|连不上/i.test(raw)) {
        setError(
          "连不上登录服务。公网站点请确认已重新部署；本机开发若在国内需开代理。",
        );
      } else {
        setError(raw);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      ref={overlayRef}
      className="paper-overlay fixed inset-x-0 top-0 z-50 flex h-dvh items-end justify-center overflow-hidden p-4 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={sheetRef}
        className="paper-sheet max-h-full min-h-0 w-full max-w-md overflow-y-auto overscroll-contain rounded-t-2xl p-5 sm:rounded-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p id="auth-title" className="font-display text-[1.35rem] leading-tight text-[var(--ink)]">
              <span className="ink-underline">
                {quotaMessage
                  ? mode === "login" ? "登录后继续生成" : "注册后继续生成"
                  : mode === "login" ? "登录" : "注册账号"}
              </span>
            </p>
            <p className="mt-2 text-xs leading-5 text-[var(--ink-soft)]">
              {quotaMessage
                ? `${quotaMessage}已排好的规划和笔记会一起存进账号。`
                : "登录后规划和笔记会同步到账号，换设备也能接着用。"}
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-10 shrink-0 rounded-full border-[var(--ink)]/20 bg-white/70 px-4"
            onClick={onClose}
          >
            关闭
          </Button>
        </div>

        <div className="dialog-tabs mt-5" role="tablist" aria-label="登录或注册">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "login"}
            className="dialog-tab"
            onClick={() => {
              onModeChange("login");
              setError(null);
              setInfo(null);
            }}
          >
            登录
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "register"}
            className="dialog-tab"
            onClick={() => {
              onModeChange("register");
              setError(null);
              setInfo(null);
            }}
          >
            注册
          </button>
        </div>

        <form
          className="mt-4 space-y-3"
          onSubmit={submit}
          onFocus={(e) => {
            const target = e.target;
            if (
              target instanceof HTMLInputElement ||
              target instanceof HTMLTextAreaElement
            ) {
              revealFocusedField(target);
            }
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="auth-email">邮箱</Label>
            <Input
              id="auth-email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              required
              className="paper-field"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="auth-password">密码</Label>
            <Input
              id="auth-password"
              type="password"
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="至少 6 位"
              required
              minLength={6}
              className="paper-field"
            />
          </div>

          {mode === "register" ? (
            <div className="space-y-2">
              <button
                type="button"
                className="text-left text-xs text-[var(--coral-deep)] underline-offset-2 hover:underline"
                onClick={() => setShowKeys((v) => !v)}
              >
                {showKeys ? "收起生图 Key 配置" : "配置生图模型 Key（登录后同步）"}
              </button>
              {showKeys ? <CoverKeysForm compact /> : (
                <p className="text-xs text-[var(--ink-soft)]">
                  生图用硅基流动 Kolors，每人自备 Key，登录后同步到账号，不占用别人额度。可先注册，之后在生成页再配；
                  <a
                    href="https://cloud.siliconflow.cn"
                    target="_blank"
                    rel="noreferrer"
                    className="text-[var(--coral-deep)] underline-offset-2 hover:underline"
                  >
                    打开硅基流动（需实名）
                  </a>
                  。
                </p>
              )}
            </div>
          ) : null}

          {error ? (
            <p className="text-sm text-[var(--danger)]" role="alert">
              {error}
            </p>
          ) : null}
          {info ? (
            <p className="text-sm text-[var(--ink-soft)]" role="status">
              {info}
            </p>
          ) : null}

          <Button
            type="submit"
            className="h-11 w-full rounded-full bg-[var(--coral)] text-white hover:bg-[var(--coral-deep)]"
            disabled={busy}
          >
            {busy
              ? "请稍候…"
              : mode === "login"
                ? "登录"
                : "注册"}
          </Button>
        </form>
      </div>
    </div>
  );
}
