"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Settings } from "lucide-react";
import { AppStoreProvider, useAppStore } from "@/components/app-store";
import { AuthProvider, useAuth } from "@/components/auth-provider";
import { CalendarBoard } from "@/components/calendar-board";

// The editor, assistant, persona form and inbox are not needed for first paint.
const InsightInbox = dynamic(
  () => import("@/components/insight-inbox").then((m) => m.InsightInbox),
  { ssr: false },
);
const GeneratePanel = dynamic(
  () => import("@/components/generate-panel").then((m) => m.GeneratePanel),
  { ssr: false },
);
const PersonaPanel = dynamic(
  () => import("@/components/persona-panel").then((m) => m.PersonaPanel),
  { ssr: false },
);
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import {
  fetchCloudCoverKeys,
  saveCloudCoverKeys,
} from "@/lib/cloud-cover-keys";
import {
  fetchCloudStateWithRetry,
  flushPlannerCloud,
  registerPlannerCloudFlush,
  saveCloudState,
  subscribePlannerState,
} from "@/lib/cloud-state";
import { loadCoverKeys, mergeCoverKeys, saveCoverKeys } from "@/lib/cover-keys";
import {
  preserveInsightDeletions,
  readOpenEditorDraft,
  resolvePlannerSync,
  sealPlannerSyncPlan,
  syncFingerprint,
} from "@/lib/planner-sync";
import {
  importState,
  plannerHasContent,
  PLANNER_STORAGE_CLEARED_EVENT,
  readLivePlannerState,
  readPlannerOwner,
  rewriteCollidingPlannedPosts,
  syncActiveWorkspace,
  writePlannerOwner,
  type AppState,
} from "@/lib/store";
import { LAUNCH_PRESETS } from "@/lib/persona";
import { PERSONA_ART, PersonaStamp } from "@/components/sketchbook-art";

const TABS = [
  { id: "calendar", label: "日历" },
  { id: "insights", label: "灵感" },
] as const;

type TabId = (typeof TABS)[number]["id"];

function PersonaSwitcher({
  workspaces,
  activeId,
  onPickSaved,
  onPickLaunch,
}: {
  workspaces: { id: string; label: string; persona: { presetId: string } }[];
  activeId: string | null;
  onPickSaved: (id: string) => void;
  onPickLaunch: (preset: (typeof LAUNCH_PRESETS)[number]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [pendingLaunch, setPendingLaunch] = useState<
    (typeof LAUNCH_PRESETS)[number] | null
  >(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const active = workspaces.find((w) => w.id === activeId);
  const unused = LAUNCH_PRESETS.filter(
    (p) => !workspaces.some((w) => w.persona.presetId === p.id),
  );

  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex h-10 items-center gap-2 rounded-full border border-[var(--line-strong)] bg-[#fffdf9] pl-2 pr-3.5 text-sm text-[var(--ink)] shadow-[0_2px_0_rgba(106,76,58,0.08)] hover:border-[var(--coral)]/50"
      >
        <PersonaStamp presetId={active?.persona.presetId} size="xs" />
        <span className="max-w-[9.5rem] truncate">{active?.label ?? "选择人设"}</span>
        <ChevronDown
          className={`size-4 shrink-0 text-[var(--ink-soft)] transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open ? (
        <div
          role="listbox"
          className="paper-sheet absolute right-0 z-50 mt-2 min-w-56 overflow-hidden rounded-2xl py-1.5"
        >
          {workspaces.map((w) => {
            const selected = w.id === activeId;
            return (
              <button
                key={w.id}
                type="button"
                role="option"
                aria-selected={selected}
                className={`flex w-full items-center justify-between gap-2.5 px-3 py-2 text-left text-sm ${
                  selected
                    ? "bg-[var(--coral)]/10 text-[var(--coral-deep)]"
                    : "text-[var(--ink)] hover:bg-[var(--mist)]"
                }`}
                onClick={() => {
                  if (!selected) onPickSaved(w.id);
                  setOpen(false);
                }}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <PersonaStamp presetId={w.persona.presetId} size="xs" />
                  <span className="truncate">{w.label}</span>
                </span>
                {selected ? <Check className="size-4 shrink-0" /> : null}
              </button>
            );
          })}
          {unused.length > 0 ? (
            <>
              <div className="my-1 border-t border-[var(--ink-soft)]/15" />
              {unused.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm text-[var(--ink)] hover:bg-[var(--mist)]"
                  onClick={() => {
                    setPendingLaunch(p);
                    setOpen(false);
                  }}
                >
                  <PersonaStamp presetId={p.id} size="xs" />
                  <span className="truncate">{p.label}</span>
                </button>
              ))}
            </>
          ) : null}
        </div>
      ) : null}
      <ConfirmDialog
        open={Boolean(pendingLaunch)}
        title="选用起号方向"
        message="将新建该人设的独立笔记库，并生成未来四周路线。其他人设内容不会丢。"
        confirmLabel="继续"
        onConfirm={() => {
          if (pendingLaunch) onPickLaunch(pendingLaunch);
          setPendingLaunch(null);
        }}
        onCancel={() => setPendingLaunch(null)}
      />
    </div>
  );
}

function CloudSyncBridge({
  onGateReady,
}: {
  onGateReady: (ready: boolean) => void;
}) {
  const { user, session, ready: authReady } = useAuth();
  const { state, ready, updatePlannerState } = useAppStore();
  const [cloudReady, setCloudReady] = useState(false);
  const pulling = useRef(false);
  const pushing = useRef(false);
  const pulledOk = useRef(false);
  const syncRun = useRef(0);
  const localRef = useRef(state);
  const userIdRef = useRef(user?.id);
  const tokenRef = useRef(session?.access_token);
  const lastPushedFp = useRef("");
  const lastPushedAt = useRef("");
  const pendingPush = useRef<AppState | null>(null);
  const suppressPushUntil = useRef(0);
  const ignoreReloadUntil = useRef(0);
  const pushNowRef = useRef<(explicit?: AppState) => Promise<boolean>>(async () => true);
  /** Account already signed in when the page loaded (undefined until auth is known). */
  const bootUserId = useRef<string | null | undefined>(undefined);
  localRef.current = state;
  userIdRef.current = user?.id;
  tokenRef.current = session?.access_token;

  pushNowRef.current = async (explicit?: AppState) => {
    const userId = userIdRef.current;
    if (!userId) return true;
    const picked = syncActiveWorkspace(
      explicit ?? pendingPush.current ?? readLivePlannerState() ?? localRef.current,
    );
    const live = readLivePlannerState();
    const next = live ? preserveInsightDeletions(picked, live) : picked;
    pendingPush.current = next;
    if (!plannerHasContent(next)) {
      pendingPush.current = null;
      return true;
    }
    if (!pulledOk.current) return false;
    const fp = syncFingerprint(next);
    if (fp === lastPushedFp.current) {
      pendingPush.current = null;
      return true;
    }
    if (pushing.current) return false;
    pushing.current = true;
    pendingPush.current = null;
    ignoreReloadUntil.current = Date.now() + 8000;
    let saved = false;
    try {
      const updatedAt = await saveCloudState(userId, next, tokenRef.current);
      lastPushedFp.current = fp;
      lastPushedAt.current = updatedAt;
      saved = true;
    } catch (err) {
      console.error("cloud save failed", err);
      // A newer snapshot may already be waiting (for example 发布 landed
      // while this older draft upload was in flight). Do not put the old
      // copy back in front of it.
      if (!pendingPush.current) pendingPush.current = next;
    } finally {
      pushing.current = false;
    }
    if (!saved) return false;
    if (
      pendingPush.current &&
      syncFingerprint(pendingPush.current) !== lastPushedFp.current
    ) {
      return pushNowRef.current(pendingPush.current);
    }
    return true;
  };

  useEffect(() => {
    registerPlannerCloudFlush((explicit) => pushNowRef.current(explicit));
    return () => registerPlannerCloudFlush(null);
  }, []);

  useEffect(() => {
    if (!authReady || !ready) {
      onGateReady(false);
      return;
    }
    if (bootUserId.current === undefined) bootUserId.current = user?.id ?? null;
    if (!user || !tokenRef.current) {
      lastPushedFp.current = "";
      lastPushedAt.current = "";
      pendingPush.current = null;
      pulledOk.current = false;
      setCloudReady(false);
      onGateReady(true);
      return;
    }

    const userId = user.id;
    let cancelled = false;

    async function syncFromCloud(opts?: { quiet?: boolean }) {
      const runId = ++syncRun.current;
      pulling.current = true;
      // Show the saved notes after 4s instead of blocking on a slow network.
      // Pushes stay off (cloudReady) until the pull finishes, so nothing is overwritten.
      let softRelease = 0;
      if (!opts?.quiet) {
        onGateReady(false);
        setCloudReady(false);
        softRelease = window.setTimeout(() => {
          if (!cancelled && syncRun.current === runId) onGateReady(true);
        }, 4000);
      }
      try {
        const remote = await fetchCloudStateWithRetry(userId, tokenRef.current);
        if (cancelled || syncRun.current !== runId) return;
        const local = syncActiveWorkspace(
          readLivePlannerState() ?? localRef.current,
        );
        let remoteState = null;
        try {
          remoteState = remote?.data
            ? importState(JSON.stringify(remote.data))
            : null;
        } catch (err) {
          console.error("import cloud state failed", err);
          throw new Error("云端笔记格式无法读取");
        }
        const remoteFp = remoteState ? syncFingerprint(remoteState) : "";
        const remoteAt = remote?.updatedAt ?? "";
        pulledOk.current = true;

        // Notes written while signed out (or by another account) must never
        // change an account that already has cloud notes: the cloud copy wins.
        // A brand-new account with an empty cloud keeps what was written before signing up.
        const owner = readPlannerOwner();
        const ownsLocal =
          owner === userId || (!owner && bootUserId.current === userId);
        writePlannerOwner(userId);
        if (!ownsLocal && remoteState && plannerHasContent(remoteState)) {
          const cloud = rewriteCollidingPlannedPosts(remoteState);
          suppressPushUntil.current = Date.now() + 2000;
          lastPushedFp.current = remoteFp;
          if (remoteAt) lastPushedAt.current = remoteAt;
          pendingPush.current = null;
          updatePlannerState(() => cloud);
          return;
        }

        let plan;
        try {
          plan = sealPlannerSyncPlan(
            resolvePlannerSync(local, remoteState),
            local,
            remoteFp,
            readOpenEditorDraft(),
          );
        } catch (err) {
          console.error("merge cloud state failed", err);
          throw new Error("云端笔记合并失败");
        }
        const canApply = !opts?.quiet || Date.now() >= ignoreReloadUntil.current;
        if (plan.applyLocal && canApply) {
          suppressPushUntil.current = Date.now() + 2000;
          if (remoteAt) lastPushedAt.current = remoteAt;
          // Functional update: an absolute replace would discard a delete
          // already queued in this turn and paint the inspiration back.
          updatePlannerState((current) => {
            const base = syncActiveWorkspace(current);
            const liveNow = readLivePlannerState();
            const seeded = liveNow ? preserveInsightDeletions(base, liveNow) : base;
            const refreshed = sealPlannerSyncPlan(
              resolvePlannerSync(seeded, remoteState),
              seeded,
              remoteFp,
              readOpenEditorDraft(),
            );
            if (!refreshed.applyLocal) return current;
            const painted = rewriteCollidingPlannedPosts(
              preserveInsightDeletions(refreshed.applyLocal, seeded),
            );
            if (syncFingerprint(painted) === remoteFp) {
              lastPushedFp.current = remoteFp;
            }
            return painted;
          });
        } else if (!opts?.quiet) {
          lastPushedFp.current = remoteFp || syncFingerprint(plan.upload ?? local);
          if (remoteAt) lastPushedAt.current = remoteAt;
        }
        const liveNow = syncActiveWorkspace(
          readLivePlannerState() ?? localRef.current,
        );
        const uploadSource = plan.upload
          ? preserveInsightDeletions(plan.upload, liveNow)
          : canApply
            ? plan.applyLocal
            : null;
        const upload = uploadSource
          ? rewriteCollidingPlannedPosts(uploadSource)
          : null;
        if (upload && syncFingerprint(upload) !== remoteFp) {
          pendingPush.current = upload;
          try {
            await pushNowRef.current(upload);
          } catch (err) {
            console.error("cloud save after pull failed", err);
          }
        }
      } catch (err) {
        console.error("cloud pull failed", err);
      } finally {
        window.clearTimeout(softRelease);
        if (syncRun.current === runId) {
          pulling.current = false;
          if (!cancelled) {
            onGateReady(true);
            if (pulledOk.current) {
              setCloudReady(true);
              if (pendingPush.current) {
                void pushNowRef.current(pendingPush.current);
              }
            } else {
              setCloudReady(false);
            }
          }
        }
      }
    }

    // Token refresh must not tear the editor down. The access token lives in
    // tokenRef and is read on each pull; restarting this effect blanks the page.
    void syncFromCloud(pulledOk.current ? { quiet: true } : undefined);

    const pullQuiet = () => {
      if (cancelled || pulling.current) return;
      void syncFromCloud({ quiet: true });
    };
    const onCleared = () => {
      window.location.reload();
    };
    const onVis = () => {
      if (document.visibilityState === "visible") pullQuiet();
      else void pushNowRef.current();
    };
    const onPageHide = () => {
      void pushNowRef.current();
    };
    window.addEventListener(PLANNER_STORAGE_CLEARED_EVENT, onCleared);
    window.addEventListener("focus", pullQuiet);
    window.addEventListener("pagehide", onPageHide);
    document.addEventListener("visibilitychange", onVis);
    const poll = window.setInterval(pullQuiet, 60_000);
    const unsubscribe = subscribePlannerState(userId, pullQuiet, {
      getToken: () => tokenRef.current ?? undefined,
      knownAt: () => lastPushedAt.current,
    });

    return () => {
      cancelled = true;
      unsubscribe();
      window.removeEventListener(PLANNER_STORAGE_CLEARED_EVENT, onCleared);
      window.removeEventListener("focus", pullQuiet);
      window.removeEventListener("pagehide", onPageHide);
      document.removeEventListener("visibilitychange", onVis);
      window.clearInterval(poll);
    };
  }, [ready, authReady, user?.id, updatePlannerState, onGateReady]);

  useEffect(() => {
    if (!ready || !user || !cloudReady || pulling.current) return;
    if (Date.now() < suppressPushUntil.current) return;
    const next = syncActiveWorkspace(state);
    if (!plannerHasContent(next)) return;
    if (syncFingerprint(next) === lastPushedFp.current) return;
    const timer = window.setTimeout(() => {
      void pushNowRef.current(next);
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [state, ready, user, cloudReady]);

  return null;
}

/** Pull / push each user's own AI keys on login (never shared site quota). */
function CoverKeysSyncBridge() {
  const { user } = useAuth();

  useEffect(() => {
    if (!user) return;
    let cancelled = false;

    const userId = user.id;

    async function syncKeys() {
      try {
        const remote = await fetchCloudCoverKeys(userId);
        if (cancelled) return;
        const plan = mergeCoverKeys(loadCoverKeys(), remote);
        if (plan.writeLocal) saveCoverKeys(plan.keys);
        if (plan.writeRemote) await saveCloudCoverKeys(userId, plan.keys);
      } catch (err) {
        console.error("cover keys sync failed", err);
      }
    }

    void syncKeys();
    const onVis = () => {
      if (document.visibilityState === "visible") void syncKeys();
    };
    window.addEventListener("focus", syncKeys);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", syncKeys);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [user?.id]);

  return null;
}

function PlannerInner() {
  const [tab, setTab] = useState<TabId>("calendar");
  const [generateOpen, setGenerateOpen] = useState(false);
  const [editingPostId, setEditingPostId] = useState<string | null>(null);
  const [personaOpen, setPersonaOpen] = useState(false);
  const {
    state,
    setSelectedPostId,
    startLaunchPreset,
    pickSavedPersona,
    resetAll,
    ready: storeReady,
  } = useAppStore();
  const { authEnabled, user, openAuth, signOut, ready: authReady } = useAuth();
  const [cloudGateReady, setCloudGateReady] = useState(false);
  const [launching, setLaunching] = useState<{
    id: (typeof LAUNCH_PRESETS)[number]["id"];
    label: string;
  } | null>(null);
  const bootReady = storeReady && authReady && cloudGateReady;
  const needsOnboarding = bootReady && !state.activeWorkspaceId;

  async function onSignOut() {
    if (!(await flushPlannerCloud())) {
      window.alert("还有改动没存到云端，暂时不能退出，以免丢失。请检查网络，稍等几秒再试。");
      return;
    }
    await signOut();
    resetAll();
    setPersonaOpen(false);
    setGenerateOpen(false);
    setEditingPostId(null);
    setTab("calendar");
  }

  function openGenerate(postId: string) {
    setSelectedPostId(postId);
    setEditingPostId(postId);
    setPersonaOpen(false);
    setTab("calendar");
    setGenerateOpen(true);
  }

  function closeGenerate() {
    setGenerateOpen(false);
    setEditingPostId(null);
  }

  function openPersona() {
    setGenerateOpen(false);
    setPersonaOpen(true);
  }

  function closePersona() {
    setPersonaOpen(false);
    setTab("calendar");
  }

  async function onPickLaunch(preset: (typeof LAUNCH_PRESETS)[number]) {
    if (launching) return;
    setLaunching({ id: preset.id, label: preset.label });
    const reduceMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    await new Promise((resolve) =>
      window.setTimeout(resolve, reduceMotion ? 120 : 1100),
    );
    startLaunchPreset(preset.id);
    setTab("calendar");
    setPersonaOpen(false);
    window.setTimeout(() => setLaunching(null), reduceMotion ? 0 : 280);
  }

  const heroSupport = launching
    ? `已选「${launching.label}」，正在为你排未来 4 周起号路线…`
    : null;

  const showMainToolbar =
    bootReady && !needsOnboarding && !launching && !generateOpen && !personaOpen;

  return (
    <div className="relative">
      <CloudSyncBridge onGateReady={setCloudGateReady} />
      <CoverKeysSyncBridge />
      <header className="app-header hero-panel relative z-40 px-[max(1.25rem,4vw)] pb-2 pt-5 sm:pt-7">
        <div className="relative z-10 mx-auto w-full max-w-5xl">
          <div className="flex items-center justify-between gap-4">
            <div className="flex min-w-0 items-center gap-2.5">
              <img
                src="/app-icon-96.png"
                alt=""
                width={44}
                height={44}
                decoding="async"
                className="size-11 shrink-0 object-contain"
              />
              <div className="min-w-0">
                <p className="brand-mark text-[clamp(1.55rem,4.4vw,2rem)] tracking-wide">
                  灵感笔记
                </p>
                <h1 className="sr-only">创作管理你的灵感笔记</h1>
              </div>
            </div>
            {authEnabled ? (
              user ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-10 shrink-0 rounded-full border-[var(--ink)]/20 bg-white/70 px-4"
                  onClick={() => void onSignOut()}
                >
                  退出 {user.email?.split("@")[0]}
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-10 shrink-0 rounded-full border-[var(--ink)]/25 bg-white/70 px-4"
                  onClick={() => openAuth("login")}
                >
                  登录
                </Button>
              )
            ) : null}
          </div>

          {showMainToolbar ? (
            <div className="mt-5 flex flex-wrap items-end justify-between gap-3 border-b border-[var(--line)] pb-3">
              <nav className="flex items-center gap-5">
                {TABS.map((t) => {
                  const active = tab === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      aria-current={active ? "page" : undefined}
                      onClick={() => setTab(t.id)}
                      className="tab-link pb-0.5 text-sm font-medium"
                    >
                      {t.label}
                    </button>
                  );
                })}
              </nav>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <PersonaSwitcher
                  workspaces={state.workspaces}
                  activeId={state.activeWorkspaceId}
                  onPickSaved={pickSavedPersona}
                  onPickLaunch={(preset) => startLaunchPreset(preset.id)}
                />
                <div className="group relative shrink-0">
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="outline"
                    aria-label="人设设置"
                    className="size-10 rounded-full border-[var(--ink)]/20 bg-white/70"
                    onClick={openPersona}
                  >
                    <Settings />
                  </Button>
                  <span className="pointer-events-none absolute left-1/2 bottom-full z-50 mb-1 hidden -translate-x-1/2 whitespace-nowrap rounded-md bg-[var(--ink)] px-2 py-1 text-xs text-white shadow-sm group-hover:block group-focus-within:block">
                    人设设置
                  </span>
                </div>
              </div>
            </div>
          ) : null}

          {(!bootReady && !generateOpen) || heroSupport ? (
            <p className="mt-4 max-w-2xl text-sm leading-relaxed text-[var(--ink-soft)]">
              {!bootReady && !generateOpen ? "加载中…" : heroSupport}
            </p>
          ) : null}
        </div>
      </header>

      <div className="px-[max(1.25rem,4vw)] pt-5">
      <div className="mx-auto w-full max-w-5xl">
        {generateOpen ? (
          <div className="result-enter pb-16">
            <GeneratePanel
              key={JSON.stringify([user?.id, state.activeWorkspaceId, editingPostId])}
              postId={editingPostId}
              onClose={closeGenerate}
              onOpenPost={openGenerate}
            />
          </div>
        ) : !bootReady ? (
          <div className="studio-shell mb-16 rounded-2xl px-6 py-12 text-center text-sm text-[var(--ink-soft)]">
            正在同步你的规划…
          </div>
        ) : launching ? (
          <div className="launch-bridge studio-shell mb-16 rounded-2xl px-6 py-12 text-center">
            <p className="font-display text-lg text-[var(--ink)]">
              好的，就从「{launching.label}」开始
            </p>
            <p className="mt-2 text-sm text-[var(--ink-soft)]">
              正在按爆款起号路径，排好未来 4 周笔记…
            </p>
            <div
              className="launch-pulse mx-auto mt-6 h-1 w-40 rounded-full bg-[var(--coral)]"
              aria-hidden
            />
          </div>
        ) : needsOnboarding ? (
          <div className="pb-16">
            <h2 className="font-display text-[1.85rem] leading-tight text-[var(--ink)] sm:text-[2.15rem]">
              <span className="ink-underline">想写点什么？</span>
            </h2>
            <p className="mt-3 text-sm leading-6 text-[var(--ink-soft)]">
              选一个方向，规划未来 4 周的笔记
            </p>
            <ul className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
              {LAUNCH_PRESETS.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    disabled={Boolean(launching)}
                    onClick={() => void onPickLaunch(p)}
                    className="choice-tile flex h-full w-full flex-col overflow-hidden rounded-2xl text-center disabled:opacity-60"
                  >
                    {PERSONA_ART[p.id] ? (
                      <img
                        src={PERSONA_ART[p.id]}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        className="persona-art"
                      />
                    ) : null}
                    <span className="px-3 pb-3.5 pt-2.5">
                      <span className="block text-[0.95rem] font-medium text-[var(--ink)]">
                        {p.label}
                      </span>
                      <span className="mt-1 block text-xs leading-5 text-[var(--ink-soft)]">
                        {p.blurb}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : personaOpen ? (
          <div className="result-enter pb-16">
            <div className="app-toolbar sticky top-2 z-20 mb-5 flex items-center justify-between gap-3 rounded-2xl px-3 py-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-9 rounded-full border-[var(--ink)]/20 bg-white/70 px-4"
                onClick={closePersona}
              >
                ← 返回
              </Button>
              <p className="pr-2 text-sm text-[var(--ink-soft)]">人设配置</p>
            </div>
            <PersonaPanel onDone={closePersona} />
          </div>
        ) : (
          <div className="result-enter">
            <div className="pb-16">
              {tab === "calendar" ? (
                <CalendarBoard onOpenGenerate={openGenerate} />
              ) : null}
              {tab === "insights" ? <InsightInbox /> : null}
            </div>
          </div>
        )}
      </div>
      </div>
    </div>
  );
}

export function PlannerApp() {
  return (
    <AuthProvider>
      <AppStoreProvider>
        <PlannerInner />
      </AppStoreProvider>
    </AuthProvider>
  );
}
