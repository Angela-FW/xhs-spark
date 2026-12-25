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
import {
  type AppState,
  type FeedbackEntry,
  type InsightCard,
  type PendingCalibration,
  activateWorkspace,
  attachMaterial,
  markInsightsUsed,
  clearPlannerStorage,
  createInitialState,
  PLANNER_STORAGE_CLEARED_EVENT,
  deleteSavedPersona,
  exportState,
  hasPlannerStorage,
  importState,
  loadState,
  plannerHasContent,
  publishLivePlannerState,
  appendNextCalendarWeek,
  applyWeekTopicPatches,
  rewriteCollidingPlannedPosts,
  rebuildCalendarFromPersona,
  rollUnpublishedSchedule,
  assignDiarySeries,
  assignPostCollection,
  createNoteCollection,
  deleteNoteCollection,
  renameNoteCollection,
  publishSavedDraft,
  savePostDraft,
  saveState,
  selectSavedPersona,
  setPostPublishStatus,
  startFromPreset,
  deleteCalendarPost,
  readLivePlannerState,
  rememberDeletedInsightId,
  syncActiveWorkspace,
  updatePersonaFields,
  upsertSavedPersona,
} from "@/lib/store";
import { flushPlannerCloud } from "@/lib/cloud-state";
import { preserveInsightDeletions } from "@/lib/planner-sync";
import { clearAllCoverImages, deleteCoverImage } from "@/lib/cover-persist";
import { applyPending, proposeFromFeedback, undoLastSnapshot } from "@/lib/calibrate";
import type { CreatorPersona } from "@/lib/persona";
import { MAX_SAVED_PERSONAS, MAX_CUSTOM_PERSONAS, customPersonaCount, phaseForWeek, phaseLabel, type PresetId } from "@/lib/persona";
import { generateWeekTopicsWithAi } from "@/lib/week-ai";
import type { CalendarPost } from "@/lib/year-calendar";

type StoreApi = {
  state: AppState;
  ready: boolean;
  setSelectedPostId: (id: string | null) => void;
  addInsights: (cards: InsightCard[]) => void;
  deleteInsight: (insightId: string) => void;
  assignInsight: (insightId: string, postId: string) => void;
  markInsightsInBody: (postId: string, insightIds: string[]) => void;
  setPostStatus: (
    postId: string,
    status: "planned" | "drafted" | "published",
  ) => AppState;
  saveDraft: (
    postId: string,
    draft: {
      titles: string[];
      titleIndex: number;
      body: string;
      tags: string[];
      extra?: string;
      coverPrompt?: string;
        hasCover?: boolean;
        coverUpdatedAt?: string;
        userEdited?: boolean;
      },
    ) => AppState;
  publishDraft: (
    postId: string,
    draft: {
      titles: string[];
      titleIndex: number;
      body: string;
      tags: string[];
      extra?: string;
      coverPrompt?: string;
      hasCover?: boolean;
      coverUpdatedAt?: string;
      userEdited?: boolean;
    },
  ) => AppState;
  createCollection: (name: string) => { id?: string; error?: string };
  renameCollection: (id: string, name: string) => { error?: string };
  deleteCollection: (id: string) => void;
  setPostCollection: (postId: string, collectionId: string | null) => void;
  submitFeedback: (entry: Omit<FeedbackEntry, "id" | "createdAt">) => void;
  setPending: (pending: PendingCalibration | null) => void;
  confirmPending: () => void;
  discardPending: () => void;
  undoCalibration: () => void;
  updatePersona: (persona: CreatorPersona) => void;
  applyPersonaAndRebuild: (persona: CreatorPersona) => void;
  applySystemPreset: (id: PresetId) => void;
  startLaunchPreset: (id: PresetId) => void;
  savePersonaToList: (
    persona?: CreatorPersona,
    label?: string,
  ) => string | null;
  savePersonaToListAndRebuild: (
    persona: CreatorPersona,
    label?: string,
  ) => string | null;
  removeSavedPersona: (id: string) => void;
  pickSavedPersona: (id: string) => void;
  startBlankCustom: () => void;
  generateMoreWeek: () => void;
  planningWeek: boolean;
  deletePost: (postId: string) => void;
  exportJson: () => string;
  importJson: (json: string, opts?: { force?: boolean }) => void;
  updatePlannerState: (recipe: (current: AppState) => AppState) => void;
  resetAll: () => void;
};

const Ctx = createContext<StoreApi | null>(null);

function noteBrief(post: CalendarPost) {
  const chosen =
    post.draft?.titles?.[post.draft.titleIndex] ||
    post.draft?.titles?.find((title) => title.trim()) ||
    post.titleHint;
  const excerpt = (post.draft?.body || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
  return {
    title: chosen.trim().slice(0, 40),
    excerpt,
    status: post.status,
  };
}

function newId(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function AppStoreProvider({ children }: { children: ReactNode }) {
  // Render immediately with seed calendar so SSR/first paint never sticks on loading.
  const [state, setState] = useState<AppState>(() => createInitialState());
  const [hydrated, setHydrated] = useState(false);
  const [planningWeek, setPlanningWeek] = useState(false);
  const planningRef = useRef(false);
  const hydratedRef = useRef(false);
  const stateRef = useRef(state);
  hydratedRef.current = hydrated;
  stateRef.current = state;
  if (hydrated) {
    const live = readLivePlannerState();
    const liveIds = new Set(live?.deletedInsightIds ?? []);
    const renderedIds = new Set(state.deletedInsightIds ?? []);
    const liveColIds = new Set(live?.deletedCollectionIds ?? []);
    const renderedColIds = new Set(state.deletedCollectionIds ?? []);
    const droppingDeletion =
      !!live &&
      live.activeWorkspaceId === state.activeWorkspaceId &&
      ([...liveIds].some((id) => !renderedIds.has(id)) ||
        [...liveColIds].some((id) => !renderedColIds.has(id)));
    if (!droppingDeletion) publishLivePlannerState(state);
  }

  useEffect(() => {
    try {
      setState(loadState());
    } catch (err) {
      console.error("loadState failed, keeping seed calendar", err);
    } finally {
      setHydrated(true);
    }
    // Re-planning every unwritten note is the slowest part of opening the app.
    // Paint the saved calendar first and fix collisions once the page is idle.
    const run = () => {
      try {
        setState((current) => rewriteCollidingPlannedPosts(current));
      } catch (err) {
        console.error("rewriteCollidingPlannedPosts failed", err);
      }
    };
    const hasIdle = typeof window.requestIdleCallback === "function";
    const handle = hasIdle
      ? window.requestIdleCallback(run, { timeout: 2000 })
      : window.setTimeout(run, 300);
    return () => {
      if (hasIdle) window.cancelIdleCallback(handle);
      else window.clearTimeout(handle);
    };
  }, []);

  // After Safari clears website data, a background tab can still hold old React
  // state and write it back. Reconcile when the tab is shown again.
  useEffect(() => {
    if (!hydrated) return;

    const reconcileClearedStorage = () => {
      try {
        if (hasPlannerStorage()) return;
        let lostNotes = false;
        setState((s) => {
          if (!(s.activeWorkspaceId || s.workspaces.length > 0)) return s;
          lostNotes = true;
          return createInitialState();
        });
        if (lostNotes) {
          window.dispatchEvent(new Event(PLANNER_STORAGE_CLEARED_EVENT));
        }
      } catch (err) {
        console.error("reconcile storage failed", err);
      }
    };

    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        try {
          setState(loadState());
        } catch (err) {
          console.error("bfcache rehydrate failed", err);
        }
        return;
      }
      reconcileClearedStorage();
    };

    const onVis = () => {
      if (document.visibilityState === "visible") reconcileClearedStorage();
    };

    window.addEventListener("pageshow", onPageShow);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    setState((current) => assignDiarySeries(current));
  }, [hydrated, state]);

  // Roll unpublished schedule when the local day changes (tab focus / midnight).
  useEffect(() => {
    if (!hydrated) return;
    const sync = () => {
      setState((s) => rollUnpublishedSchedule(s));
    };
    const onVis = () => {
      if (document.visibilityState === "visible") sync();
    };
    window.addEventListener("focus", sync);
    document.addEventListener("visibilitychange", onVis);
    const id = window.setInterval(sync, 60_000);
    return () => {
      window.removeEventListener("focus", sync);
      document.removeEventListener("visibilitychange", onVis);
      window.clearInterval(id);
    };
  }, [hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    const live = readLivePlannerState();
    const next = live ? preserveInsightDeletions(state, live) : state;
    const lostDeletion =
      next.insights.length !== state.insights.length ||
      (next.deletedInsightIds ?? []).some(
        (id) => !(state.deletedInsightIds ?? []).includes(id),
      ) ||
      (next.collections ?? []).length !== (state.collections ?? []).length ||
      (next.deletedCollectionIds ?? []).some(
        (id) => !(state.deletedCollectionIds ?? []).includes(id),
      ) ||
      next.posts.some(
        (post, index) => post.collectionId !== state.posts[index]?.collectionId,
      );
    if (lostDeletion) {
      setState(next);
      return;
    }
    try {
      saveState(state);
    } catch (err) {
      console.error("saveState failed", err);
    }
  }, [state, hydrated]);

  const setSelectedPostId = useCallback((id: string | null) => {
    setState((s) => ({ ...s, selectedPostId: id }));
  }, []);

  const addInsights = useCallback((cards: InsightCard[]) => {
    setState((s) => ({ ...s, insights: [...cards, ...s.insights] }));
  }, []);

  const flushLocal = (next: AppState) => {
    stateRef.current = next;
    publishLivePlannerState(next);
    if (!hydratedRef.current) return;
    try {
      saveState(next);
    } catch (err) {
      console.error("saveState failed", err);
    }
  };

  const deleteInsight = useCallback((insightId: string) => {
    const drop = (current: AppState) =>
      syncActiveWorkspace({
        ...current,
        insights: current.insights.filter((i) => i.id !== insightId),
        deletedInsightIds: rememberDeletedInsightId(
          current.deletedInsightIds,
          insightId,
        ),
      });
    // Publish before React flushes. A cloud pull finishing in between
    // otherwise merges the pre-delete snapshot and writes it back.
    const eager = drop(stateRef.current);
    flushLocal(eager);
    void flushPlannerCloud(eager);
    setState((current) => {
      const next = drop(current);
      flushLocal(next);
      void flushPlannerCloud(next);
      return next;
    });
  }, []);

  const assignInsight = useCallback((insightId: string, postId: string) => {
    setState((s) => {
      const insight = s.insights.find((i) => i.id === insightId);
      if (!insight) return s;
      return attachMaterial(
        s,
        postId,
        {
          id: newId("mat"),
          summary: insight.summary,
          polished: insight.polished,
          sourceInsightId: insight.id,
        },
        insightId,
      );
    });
  }, []);

  const markInsightsInBody = useCallback((postId: string, insightIds: string[]) => {
    setState((s) => markInsightsUsed(s, postId, insightIds, () => newId("mat")));
  }, []);

  const setPostStatus = useCallback(
    (postId: string, status: "planned" | "drafted" | "published") => {
      const next = setPostPublishStatus(stateRef.current, postId, status);
      flushLocal(next);
      setState(next);
      return next;
    },
    [],
  );

  const saveDraft = useCallback(
    (
      postId: string,
      draft: {
        titles: string[];
        titleIndex: number;
        body: string;
        tags: string[];
        extra?: string;
        coverPrompt?: string;
        hasCover?: boolean;
        coverUpdatedAt?: string;
        userEdited?: boolean;
      },
    ) => {
      const next = savePostDraft(stateRef.current, postId, draft);
      flushLocal(next);
      setState(next);
      void flushPlannerCloud(next);
      return next;
    },
    [],
  );

  const publishDraft = useCallback(
    (
      postId: string,
      draft: {
        titles: string[];
        titleIndex: number;
        body: string;
        tags: string[];
        extra?: string;
        coverPrompt?: string;
        hasCover?: boolean;
        coverUpdatedAt?: string;
        userEdited?: boolean;
      },
    ) => {
      const next = publishSavedDraft(stateRef.current, postId, draft);
      flushLocal(next);
      setState(next);
      void flushPlannerCloud(next);
      return next;
    },
    [],
  );

  const createCollection = useCallback((name: string) => {
    const result = createNoteCollection(stateRef.current, name);
    if (result.error || !result.id) return { error: result.error ?? "创建失败" };
    flushLocal(result.state);
    setState(result.state);
    return { id: result.id };
  }, []);

  const renameCollection = useCallback((id: string, name: string) => {
    const result = renameNoteCollection(stateRef.current, id, name);
    if (result.error) return { error: result.error };
    if (result.state === stateRef.current) return {};
    flushLocal(result.state);
    setState(result.state);
    return {};
  }, []);

  const deleteCollection = useCallback((id: string) => {
    const drop = (current: AppState) => deleteNoteCollection(current, id);
    const eager = drop(stateRef.current);
    flushLocal(eager);
    void flushPlannerCloud(eager);
    setState((current) => {
      const next = drop(current);
      flushLocal(next);
      void flushPlannerCloud(next);
      return next;
    });
  }, []);

  const setPostCollection = useCallback(
    (postId: string, collectionId: string | null) => {
      const next = assignPostCollection(stateRef.current, postId, collectionId);
      if (next === stateRef.current) return;
      flushLocal(next);
      setState(next);
    },
    [],
  );

  const submitFeedback = useCallback(
    (entry: Omit<FeedbackEntry, "id" | "createdAt">) => {
      setState((s) => {
        const full: FeedbackEntry = {
          ...entry,
          id: newId("fb"),
          createdAt: new Date().toISOString(),
        };
        const withFb = { ...s, feedback: [full, ...s.feedback] };
        const pending = proposeFromFeedback(withFb, full);
        return { ...withFb, pending };
      });
    },
    [],
  );

  const setPending = useCallback((pending: PendingCalibration | null) => {
    setState((s) => ({ ...s, pending }));
  }, []);

  const confirmPending = useCallback(() => {
    setState((s) => (s.pending ? applyPending(s, s.pending) : s));
  }, []);

  const discardPending = useCallback(() => {
    setState((s) => ({ ...s, pending: null }));
  }, []);

  const undoCalibration = useCallback(() => {
    setState((s) => undoLastSnapshot(s));
  }, []);

  const updatePersona = useCallback((persona: CreatorPersona) => {
    setState((s) => rewriteCollidingPlannedPosts(updatePersonaFields(s, persona)));
  }, []);

  // A freshly built calendar (new persona, rebuild) gets model titles once it lands.
  const titleAfterBuild = useRef<{
    workspaceId: string | null;
    workspaceIds: Set<string>;
    titles: Map<string, string>;
    at: number;
  } | null>(null);
  const markCalendarBuild = useCallback(() => {
    const s = stateRef.current;
    titleAfterBuild.current = {
      workspaceId: s.activeWorkspaceId ?? null,
      workspaceIds: new Set(s.workspaces.map((w) => w.id)),
      titles: new Map(s.posts.map((post) => [post.id, post.titleHint])),
      at: Date.now(),
    };
  }, []);

  const applyPersonaAndRebuild = useCallback((persona: CreatorPersona) => {
    markCalendarBuild();
    setState((s) => rebuildCalendarFromPersona(s, persona));
  }, [markCalendarBuild]);

  const applySystemPreset = useCallback((id: PresetId) => {
    markCalendarBuild();
    setState((s) => {
      const existing = s.workspaces.find((w) => w.persona.presetId === id);
      if (existing) return activateWorkspace(s, existing.id);
      return startFromPreset(s, id);
    });
  }, [markCalendarBuild]);

  const startLaunchPreset = useCallback((id: PresetId) => {
    markCalendarBuild();
    setState((s) => {
      if (s.workspaces.length >= MAX_SAVED_PERSONAS) {
        alert(`人设最多 ${MAX_SAVED_PERSONAS} 个，请先删除一个再新建`);
        return s;
      }
      return startFromPreset(s, id);
    });
  }, [markCalendarBuild]);

  const savePersonaToList = useCallback(
    (persona?: CreatorPersona, label?: string) => {
      let savedId: string | null = null;
      setState((s) => {
        const result = upsertSavedPersona(s, persona ?? s.persona, {
          id: s.activeWorkspaceId,
          label: label || persona?.name,
        });
        if (result.error) {
          alert(result.error);
          return s;
        }
        savedId = result.id ?? null;
        return rewriteCollidingPlannedPosts(result.state);
      });
      return savedId;
    },
    [],
  );

  const savePersonaToListAndRebuild = useCallback(
    (persona: CreatorPersona, label?: string) => {
      let savedId: string | null = null;
      markCalendarBuild();
      setState((s) => {
        const result = upsertSavedPersona(s, persona, {
          id: s.activeWorkspaceId,
          label: label || persona.name,
        });
        if (result.error) {
          alert(result.error);
          return s;
        }
        savedId = result.id ?? null;
        return rebuildCalendarFromPersona(result.state, result.state.persona);
      });
      return savedId;
    },
    [markCalendarBuild],
  );

  const removeSavedPersona = useCallback((id: string) => {
    setState((s) => deleteSavedPersona(s, id));
  }, []);

  const pickSavedPersona = useCallback((id: string) => {
    setState((s) => selectSavedPersona(s, id));
  }, []);

  const startBlankCustom = useCallback(() => {
    setState((s) => {
      if (customPersonaCount(s.workspaces) >= MAX_CUSTOM_PERSONAS) {
        alert(`自定义人设最多 ${MAX_CUSTOM_PERSONAS} 个，请先删除一个再新建`);
        return s;
      }
      if (s.workspaces.length >= MAX_SAVED_PERSONAS) {
        alert(`人设最多 ${MAX_SAVED_PERSONAS} 个，请先删除一个再新建`);
        return s;
      }
      return startFromPreset(s, "custom");
    });
  }, []);

  /** Let the model title freshly planned notes; the local placeholder stays if it fails. */
  const titleNewPosts = useCallback(async (postIds: string[]) => {
    const wanted = new Set(postIds);
    const calendarOrder = (a: CalendarPost, b: CalendarPost) =>
      a.week - b.week || a.indexInWeek - b.indexInWeek;
    const queue = stateRef.current.posts.filter((post) => wanted.has(post.id)).sort(calendarOrder);
    const done = new Set<string>();
    for (let i = 0; i < queue.length; i += 4) {
      const current = stateRef.current;
      const batch = queue
        .slice(i, i + 4)
        .map((item) => current.posts.find((post) => post.id === item.id))
        .filter((post): post is CalendarPost => !!post && post.status === "planned");
      batch.forEach((post) => done.add(post.id));
      if (!batch.length) continue;
      const originals = new Map(batch.map((post) => [post.id, post.titleHint]));
      const phaseId = phaseForWeek(batch[0].week, current.persona);
      const phase = current.persona.phases.find((item) => item.id === phaseId);
      const earlier = current.posts
        .filter((post) => !wanted.has(post.id) || (done.has(post.id) && !originals.has(post.id)))
        .sort(calendarOrder)
        .map((post) => noteBrief(post));
      try {
        const topics = await generateWeekTopicsWithAi({
          persona: current.persona,
          posts: batch,
          earlier,
          phaseLabel: phase?.label || phaseLabel(phaseId, current.persona),
          phaseFocus: phase?.focus || "",
        });
        setState((latest) => {
          const patched = applyWeekTopicPatches(latest, topics, originals);
          if (patched === latest) return latest;
          flushLocal(patched);
          void flushPlannerCloud(patched);
          return patched;
        });
        await new Promise((resolve) => window.setTimeout(resolve, 0));
      } catch (err) {
        console.error("week topics", err);
      }
    }
  }, []);

  const runTitleJob = useCallback((postIds: string[]) => {
    if (!postIds.length || planningRef.current) return;
    planningRef.current = true;
    setPlanningWeek(true);
    void titleNewPosts(postIds).finally(() => {
      planningRef.current = false;
      setPlanningWeek(false);
    });
  }, [titleNewPosts]);

  useEffect(() => {
    const mark = titleAfterBuild.current;
    if (!mark || !hydrated) return;
    titleAfterBuild.current = null;
    if (Date.now() - mark.at > 5000) return;
    const workspaceId = state.activeWorkspaceId ?? null;
    const sameWorkspace = workspaceId === mark.workspaceId;
    if (!sameWorkspace && workspaceId && mark.workspaceIds.has(workspaceId)) return;
    const fresh = state.posts
      .filter((post) => post.status === "planned")
      .filter((post) => !sameWorkspace || mark.titles.get(post.id) !== post.titleHint)
      .map((post) => post.id);
    runTitleJob(fresh);
  }, [state, hydrated, runTitleJob]);

  const generateMoreWeek = useCallback(() => {
    if (planningRef.current) return;
    const beforeIds = new Set(stateRef.current.posts.map((post) => post.id));
    const next = appendNextCalendarWeek(stateRef.current);
    const added = next.posts.filter((post) => !beforeIds.has(post.id));
    flushLocal(next);
    stateRef.current = next;
    setState(next);
    void flushPlannerCloud(next);
    runTitleJob(added.map((post) => post.id));
  }, [runTitleJob]);

  const deletePost = useCallback((postId: string) => {
    void deleteCoverImage(postId).catch((err) => {
      console.error("delete cover failed", err);
    });
    const drop = (current: AppState) => deleteCalendarPost(current, postId);
    const eager = drop(stateRef.current);
    flushLocal(eager);
    void flushPlannerCloud(eager);
    setState((current) => {
      const next = drop(current);
      flushLocal(next);
      void flushPlannerCloud(next);
      return next;
    });
  }, []);

  const exportJson = useCallback(() => exportState(state), [state]);

  const importJson = useCallback((json: string, opts?: { force?: boolean }) => {
    const next = importState(json);
    if (opts?.force) {
      if (!plannerHasContent(next)) clearPlannerStorage();
      setState(next);
      return;
    }
    setState((s) =>
      !plannerHasContent(next) && plannerHasContent(s) ? s : next,
    );
  }, []);

  const updatePlannerState = useCallback(
    (recipe: (current: AppState) => AppState) => {
      setState((current) => recipe(current));
    },
    [],
  );

  const resetAll = useCallback(() => {
    clearPlannerStorage();
    void clearAllCoverImages().catch((err) => {
      console.error("clear covers failed", err);
    });
    setState(createInitialState());
  }, []);

  const api = useMemo<StoreApi>(
    () => ({
      state,
      ready: hydrated,
      setSelectedPostId,
      addInsights,
      deleteInsight,
      assignInsight,
      markInsightsInBody,
      setPostStatus,
      saveDraft,
      publishDraft,
      createCollection,
      renameCollection,
      deleteCollection,
      setPostCollection,
      submitFeedback,
      setPending,
      confirmPending,
      discardPending,
      undoCalibration,
      updatePersona,
      applyPersonaAndRebuild,
      applySystemPreset,
      startLaunchPreset,
      savePersonaToList,
      savePersonaToListAndRebuild,
      removeSavedPersona,
      pickSavedPersona,
      startBlankCustom,
      generateMoreWeek,
      planningWeek,
      deletePost,
      exportJson,
      importJson,
      updatePlannerState,
      resetAll,
    }),
    [
      state,
      hydrated,
      setSelectedPostId,
      addInsights,
      deleteInsight,
      assignInsight,
      markInsightsInBody,
      setPostStatus,
      saveDraft,
      publishDraft,
      createCollection,
      renameCollection,
      deleteCollection,
      setPostCollection,
      submitFeedback,
      setPending,
      confirmPending,
      discardPending,
      undoCalibration,
      updatePersona,
      applyPersonaAndRebuild,
      applySystemPreset,
      startLaunchPreset,
      savePersonaToList,
      savePersonaToListAndRebuild,
      removeSavedPersona,
      pickSavedPersona,
      startBlankCustom,
      generateMoreWeek,
      planningWeek,
      deletePost,
      exportJson,
      importJson,
      updatePlannerState,
      resetAll,
    ],
  );

  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}

export function useAppStore() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useAppStore must be used within AppStoreProvider");
  return ctx;
}
