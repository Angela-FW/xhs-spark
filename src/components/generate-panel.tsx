"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, Copy, Eraser, Redo2, RefreshCw, Sparkles, Undo2 } from "lucide-react";
import { useAppStore } from "@/components/app-store";
import { CoverCanvasSpotArt, PersonaStamp } from "@/components/sketchbook-art";
import { EditorAssistant, type AssistantHandle } from "./editor-assistant";
import type { EditValue } from "@/lib/editor-assistant";
import { useAuth } from "@/components/auth-provider";
import { flushPlannerCloud } from "@/lib/cloud-state";
import {
  registerOpenEditor,
  type OpenEditorSnapshot,
} from "@/lib/planner-sync";
import { CoverKeysModal } from "@/components/cover-keys-modal";
import {
  generateNoteFromPost,
  generateTitleCandidates,
  readableTitleOptions,
  formatFullNote,
  type GeneratedNote,
} from "@/lib/note-gen";
import { earlierNotesInCollection } from "@/lib/collection-series";
import { generateNoteBodyForPost, polishInsightsIntoBody } from "@/lib/note-ai";
import { buildLocalNoteTags, cleanSavedNoteTags } from "@/lib/note-tags";
import { recommendInsightsForPost } from "@/lib/insights";
import { reflectPersonaFromNotes } from "@/lib/persona-reflect";
import {
  deleteCoverImage,
  loadCoverImageUrl,
  persistCoverImage,
} from "@/lib/cover-persist";
import {
  hasUsableCoverKeys,
  usesLocalCoverFallback,
} from "@/lib/cover-keys";
import {
  coverPromptPlaceholderForPersona,
  pillarLabel,
  phaseLabel,
} from "@/lib/persona";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { phraseWithin } from "@/lib/phrase";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { CollectionPicker } from "@/components/collection-picker";
import { ConfirmDialog } from "@/components/confirm-dialog";

const TITLE_MAX_CHARS = 20;

function titleChars(value: string): string[] {
  return Array.from(value);
}

function limitTitleInput(
  previous: string,
  incoming: string,
  composing: boolean,
): string {
  if (composing) return incoming;
  const incomingChars = titleChars(incoming);
  if (incomingChars.length <= TITLE_MAX_CHARS) return incoming;
  const previousLen = titleChars(previous).length;
  if (previousLen > TITLE_MAX_CHARS && incomingChars.length < previousLen) {
    return incoming;
  }
  if (incomingChars.length > previousLen + 1) {
    const fitted = phraseWithin(incoming, TITLE_MAX_CHARS);
    if (fitted) return fitted;
  }
  return incomingChars.slice(0, TITLE_MAX_CHARS).join("");
}

function keepEditableInView(el: HTMLElement) {
  const align = () => {
    const vv = window.visualViewport;
    const rect = el.getBoundingClientRect();
    if (!vv) {
      el.scrollIntoView({ block: "nearest", inline: "nearest" });
      return;
    }
    const top = vv.offsetTop + 12;
    const bottom = vv.offsetTop + vv.height - 12;
    if (rect.top < top || rect.bottom > bottom) {
      el.scrollIntoView({ block: "center", inline: "nearest" });
    }
  };
  align();
  window.setTimeout(align, 350);
}

function CopyBtn({ text, label }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className="h-8 rounded-full border-[var(--ink)]/20 bg-white/70 px-3 text-xs"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      {copied ? "已复制" : label ?? "复制"}
    </Button>
  );
}

type BodyHistory = { postId: string; stack: string[]; index: number; at: number };
const BODY_HISTORY_LIMIT = 50;

export function GeneratePanel({
  postId,
  onClose,
  onOpenPost,
}: {
  postId?: string | null;
  onClose?: () => void;
  onOpenPost?: (postId: string) => void;
}) {
  const { state, saveDraft, publishDraft, updatePersona, markInsightsInBody } = useAppStore();
  const { requireAuth, user } = useAuth();
  const lookupId = postId ?? state.selectedPostId;
  const post =
    state.posts.find((p) => p.id === lookupId) ??
    null;
  // PlannerInner keys this editor by account, workspace and post. Only a new
  // note needs an initial generation; a restored empty body is intentional.
  const [draftExtra, setDraftExtra] = useState(post?.draft?.extra ?? "");
  const [note, setNote] = useState<GeneratedNote | null>(() => {
    if (!post) return null;
    const collectionName = post.collectionId
      ? state.collections.find((c) => c.id === post.collectionId)?.name
      : undefined;
    if (post.draft) {
      const savedTitles = post.draft.titles?.length ? post.draft.titles : [post.titleHint];
      const picked = readableTitleOptions(
        post,
        state.persona,
        savedTitles,
        post.draft.titleIndex ?? 0,
      );
      const titles = picked.titles;
      const activeTitle = titles[picked.titleIndex] ?? titles[0] ?? post.titleHint;
      const tags = post.status === "published"
        ? (post.draft.tags ?? [])
        : cleanSavedNoteTags(post.draft.tags, {
            persona: state.persona,
            post,
            title: activeTitle,
            body: post.draft.body,
            angle: post.angle,
            collectionName,
          });
      return {
        titles,
        body: post.draft.body,
        tags,
        coverIdeas: [],
        coverPrompt: "",
      };
    }
    const shell = generateNoteFromPost(post, state.persona, "", undefined, 0, collectionName);
    const picked = readableTitleOptions(post, state.persona, shell.titles);
    return { ...shell, titles: picked.titles, body: "" };
  });
  const [titleIndex, setTitleIndex] = useState(() => {
    if (!post?.draft) return 0;
    return readableTitleOptions(
      post,
      state.persona,
      post.draft.titles,
      post.draft.titleIndex ?? 0,
    ).titleIndex;
  });
  const [titleSeed, setTitleSeed] = useState(0);
  const [bodySeed, setBodySeed] = useState(0);
  const assistant = useRef<AssistantHandle>(null);
  const [coverPrompt, setCoverPrompt] = useState(post?.draft?.coverPrompt ?? "");
  const [loadedCover, setLoadedCover] = useState<{ key: string; url: string | null } | null>(null);
  const coverKey = JSON.stringify([post?.id, post?.draft?.coverUpdatedAt, !!post?.draft?.hasCover]);
  const cleared = post?.draft?.hasCover === false && !!post.draft.coverUpdatedAt;
  const resultUrl = !cleared && loadedCover?.key === coverKey ? loadedCover.url : null;
  const coverReady = cleared || (loadedCover?.key === coverKey && (!!resultUrl || !post?.draft?.hasCover));
  const [busy, setBusy] = useState(false);
  const [bodyBusy, setBodyBusy] = useState(!!post && !post.draft && post.status !== "published");
  const [genError, setGenError] = useState<string | null>(null);
  const [bodyHint, setBodyHint] = useState<string | null>(null);
  const [justGenerated, setJustGenerated] = useState(false);
  const [keysModalOpen, setKeysModalOpen] = useState(false);
  const [, setKeysTick] = useState(0);
  const [localEnvReady, setLocalEnvReady] = useState(false);
  const [confirmPublish, setConfirmPublish] = useState(false);
  const [pickedInsights, setPickedInsights] = useState<string[]>([]);
  const [bodyHistory, setBodyHistory] = useState<BodyHistory>({ postId: "", stack: [], index: -1, at: 0 });
  const [saving, setSaving] = useState(false);
  const bodyReqId = useRef(0);
  const requireAuthRef = useRef(requireAuth);
  const draftExtraRef = useRef(draftExtra);
  const coverPromptRef = useRef(coverPrompt);
  const noteRef = useRef(note);
  const postRef = useRef(post);
  const titleIndexRef = useRef(titleIndex);
  const titleComposingRef = useRef(false);
  const saveDraftRef = useRef(saveDraft);
  const personaRef = useRef(state.persona);
  const postsRef = useRef(state.posts);
  const collectionsRef = useRef(state.collections);
  const mounted = useRef(false);
  const resultUrlRef = useRef(resultUrl);
  const persistTimerRef = useRef<number>(0);
  const editorDirtyRef = useRef(false);
  const editGenRef = useRef(0);
  const bodyTouchedRef = useRef(!!post?.draft?.userEdited);
  const snapshotRef = useRef<() => OpenEditorSnapshot | null>(() => null);
  useLayoutEffect(() => {
    requireAuthRef.current = requireAuth;
    draftExtraRef.current = draftExtra;
    coverPromptRef.current = coverPrompt;
    noteRef.current = note;
    postRef.current = post;
    titleIndexRef.current = titleIndex;
    saveDraftRef.current = saveDraft;
    personaRef.current = state.persona;
    postsRef.current = state.posts;
    collectionsRef.current = state.collections ?? [];
    resultUrlRef.current = resultUrl;
  });
  const hasCoverKey = hasUsableCoverKeys();

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Saved title candidates can keep a later diary day from a bad generation.
  // Put them back on this note's day so the next installment does not skip ahead.
  useEffect(() => {
    const current = postRef.current;
    const currentNote = noteRef.current;
    if (!current?.draft || current.status === "published" || !currentNote) return;
    const picked = readableTitleOptions(
      current,
      personaRef.current,
      current.draft.titles,
      current.draft.titleIndex ?? 0,
    );
    if (!picked.replaced) return;
    const saved = saveDraftRef.current(current.id, {
      titles: picked.titles,
      titleIndex: picked.titleIndex,
      body: currentNote.body,
      tags: currentNote.tags,
      extra: draftExtraRef.current,
      coverPrompt: coverPromptRef.current,
      userEdited: bodyTouchedRef.current,
    });
    const nextPost = saved.posts.find((item) => item.id === current.id);
    if (nextPost) postRef.current = nextPost;
    setNote((prev) => (prev ? { ...prev, titles: picked.titles } : prev));
    setTitleIndex(picked.titleIndex);
    titleIndexRef.current = picked.titleIndex;
  }, [post?.id]);

  useEffect(() => {
    const sync = () => setKeysTick((n) => n + 1);
    window.addEventListener("restart-cover-keys", sync);
    return () => window.removeEventListener("restart-cover-keys", sync);
  }, []);

  useEffect(() => {
    if (!usesLocalCoverFallback()) return;
    let cancelled = false;
    fetch("/api/cover-status")
      .then((res) => res.json())
      .then((data: { siliconflow?: boolean }) => {
        if (!cancelled) setLocalEnvReady(Boolean(data.siliconflow));
      })
      .catch(() => {
        if (!cancelled) setLocalEnvReady(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const currentPost = postRef.current;
    if (!currentPost || currentPost.draft || currentPost.status === "published") return;
    const persona = personaRef.current;
    const reqId = ++bodyReqId.current;
    const keepTitles = noteRef.current?.titles ?? [currentPost.titleHint];
    const title = keepTitles[0] ?? currentPost.titleHint;
    const generation = editGenRef.current;
    const targetPost = currentPost;
    const series = earlierNotesInCollection(
      targetPost,
      postsRef.current,
      collectionsRef.current ?? [],
    );
    const collectionName = targetPost.collectionId
      ? (collectionsRef.current ?? []).find((c) => c.id === targetPost.collectionId)?.name
      : series?.name;

    void (async () => {
      if (!(await requireAuthRef.current())) {
        if (!mounted.current || reqId !== bodyReqId.current) return;
        if (!postRef.current?.draft && editGenRef.current === generation) {
          setNote({
            ...generateNoteFromPost(currentPost, persona, "", title, 0, collectionName),
            titles: keepTitles,
          });
        }
        setBodyBusy(false);
        setBodyHint("免费次数已用完，暂用本地草稿；登录后可点「生成正文」用模型重写。");
        return;
      }
      try {
        const { note: next, result } = await generateNoteBodyForPost(
          targetPost,
          persona,
          "",
          title,
          0,
          keepTitles,
          undefined,
          false,
          series,
          collectionName,
        );
        if (!mounted.current || reqId !== bodyReqId.current) return;
        if (postRef.current?.draft || editGenRef.current !== generation) {
          setBodyHint("笔记已变动，已保留最新内容。");
          return;
        }
        setNote(next);
        setJustGenerated(true);
        if (targetPost.status !== "published") {
          bodyTouchedRef.current = false;
          const drafted = saveDraftRef.current(targetPost.id, {
            titles: next.titles,
            titleIndex: titleIndexRef.current,
            body: next.body,
            tags: next.tags,
            extra: draftExtraRef.current,
            coverPrompt: coverPromptRef.current,
            userEdited: false,
          });
          void flushPlannerCloud(drafted);
        }
        if (result.source === "ai") {
          const followed = series?.sections?.length
            ? `，并沿用「${series.name}」的章节`
            : series
              ? `，并接上合集「${series.name}」`
              : "";
          setBodyHint(
            result.attempts > 1
              ? `已用模型生成（第 ${result.attempts} 次成功）${followed}`
              : `已用模型生成${followed}`,
          );
        } else if (result.loginRequired) {
          setBodyHint(`${result.error || "免费次数已用完"} 暂用本地草稿；登录后可点「生成正文」用模型重写。`);
        } else {
          setBodyHint(
            `模型连续 ${result.attempts} 次失败，已改用本地模板${
              series ? "，没能接上合集前文" : ""
            }${result.error ? `：${result.error}` : ""}`,
          );
        }
      } finally {
        if (reqId === bodyReqId.current) setBodyBusy(false);
      }
    })();
    // Only reload the editor when switching notes. Cloud/persona object
    // identity changes must not reset caret, selection, or in-progress edits.
  }, [post?.id]);

  const incomingDraftKey = post?.draft
    ? [
        post.draft.editedAt ?? "",
        post.draft.body,
        String(post.draft.titleIndex ?? 0),
        post.draft.extra ?? "",
        post.draft.coverPrompt ?? "",
        post.draft.userEdited ? "1" : "0",
        (post.draft.titles ?? []).join("\0"),
        (post.draft.tags ?? []).join("\0"),
      ].join("\u001f")
    : "";

  // Another device saved this note. Show that text unless this device is mid-edit.
  useEffect(() => {
    if (!post?.draft || editorDirtyRef.current || bodyBusy) return;
    const draft = post.draft;
    const titles = draft.titles?.length
      ? readableTitleOptions(post, state.persona, draft.titles, draft.titleIndex ?? 0).titles
      : null;
    setNote((prev) => {
      if (!prev) return prev;
      const nextTitles = titles ?? prev.titles;
      const nextTags = draft.tags ?? prev.tags;
      const sameBody = prev.body === draft.body;
      const sameTitles =
        prev.titles.length === nextTitles.length &&
        prev.titles.every((title, index) => title === nextTitles[index]);
      const sameTags =
        prev.tags.length === nextTags.length &&
        prev.tags.every((tag, index) => tag === nextTags[index]);
      if (sameBody && sameTitles && sameTags) return prev;
      const next = { ...prev, body: draft.body, titles: nextTitles, tags: nextTags };
      noteRef.current = next;
      return next;
    });
    const nextTitleIndex = draft.titles?.length
      ? readableTitleOptions(post, state.persona, draft.titles, draft.titleIndex ?? 0).titleIndex
      : draft.titleIndex ?? 0;
    setTitleIndex(nextTitleIndex);
    titleIndexRef.current = nextTitleIndex;
    const nextExtra = draft.extra ?? "";
    if (nextExtra !== draftExtraRef.current) {
      draftExtraRef.current = nextExtra;
      setDraftExtra(nextExtra);
    }
    const nextCoverPrompt = draft.coverPrompt ?? "";
    if (nextCoverPrompt !== coverPromptRef.current) {
      coverPromptRef.current = nextCoverPrompt;
      setCoverPrompt(nextCoverPrompt);
    }
    bodyTouchedRef.current = Boolean(draft.userEdited);
  }, [post, incomingDraftKey, bodyBusy, state.persona]);

  useEffect(() => {
    if (!post?.id || cleared) return;
    const postId = post.id;
    let cancelled = false;
    void loadCoverImageUrl(postId)
      .then((url) => {
        if (cancelled) {
          if (url?.startsWith("blob:")) URL.revokeObjectURL(url);
          return;
        }
        setLoadedCover({ key: coverKey, url });
      })
      .catch((err) => {
        console.error("load cover failed", err);
      });
    return () => {
      cancelled = true;
    };
  }, [post?.id, coverKey, cleared]);

  useEffect(() => {
    return () => {
      if (resultUrl?.startsWith("blob:")) URL.revokeObjectURL(resultUrl);
    };
  }, [resultUrl]);

  function readSnapshot(): OpenEditorSnapshot | null {
    const current = postRef.current;
    if (!current || current.status === "published") return null;
    const currentNote = noteRef.current;
    const dirty = editorDirtyRef.current;
    const noteBody = currentNote?.body ?? "";
    const body = dirty ? noteBody : (current.draft?.body ?? noteBody);
    const titles =
      dirty && currentNote?.titles?.length
        ? currentNote.titles
        : current.draft?.titles?.length
          ? current.draft.titles
          : [current.titleHint];
    const titleIndex =
      dirty && currentNote
        ? titleIndexRef.current
        : (current.draft?.titleIndex ?? 0);
    const tags =
      dirty && currentNote ? currentNote.tags : (current.draft?.tags ?? currentNote?.tags ?? []);
    const extraValue = dirty ? draftExtraRef.current : (current.draft?.extra ?? "");
    const coverValue = dirty ? coverPromptRef.current : (current.draft?.coverPrompt ?? "");
    const meaningful =
      dirty ||
      Boolean(body.trim()) ||
      Boolean(extraValue.trim()) ||
      Boolean(coverValue.trim()) ||
      Boolean(current.draft);
    if (!meaningful) return null;
    return {
      postId: current.id,
      dirty,
      draft: {
        titles,
        titleIndex,
        body,
        tags,
        extra: extraValue,
        coverPrompt: coverValue,
        hasCover:
          Boolean(resultUrlRef.current) || Boolean(current.draft?.hasCover),
        coverUpdatedAt: current.draft?.coverUpdatedAt,
        userEdited: bodyTouchedRef.current || Boolean(current.draft?.userEdited),
      },
    };
  }
  useLayoutEffect(() => {
    snapshotRef.current = readSnapshot;
  });

  const persistDraft = useCallback(() => {
    const current = postRef.current;
    const snap = snapshotRef.current();
    if (!current || !snap?.dirty) return;
    const gen = editGenRef.current;
    const draft = snap.draft;
    const extra = draft.extra?.trim() || undefined;
    const coverPromptValue = draft.coverPrompt?.trim() || undefined;
    const prev = current.draft;
    if (prev) {
      const prevTitles = prev.titles ?? [];
      const prevTags = prev.tags ?? [];
      if (
        prev.body === draft.body &&
        prev.titleIndex === draft.titleIndex &&
        (prev.extra ?? undefined) === extra &&
        (prev.coverPrompt ?? undefined) === coverPromptValue &&
      Boolean(prev.hasCover) === Boolean(draft.hasCover) &&
      (prev.coverUpdatedAt ?? undefined) === (draft.coverUpdatedAt || undefined) &&
      Boolean(prev.userEdited) === Boolean(draft.userEdited) &&
        prevTitles.length === draft.titles.length &&
        prevTitles.every((t, i) => t === draft.titles[i]) &&
        prevTags.length === draft.tags.length &&
        prevTags.every((t, i) => t === draft.tags[i])
      ) {
        if (editGenRef.current === gen) editorDirtyRef.current = false;
        return;
      }
    }
    const next = saveDraftRef.current(current.id, draft);
    const saved = next.posts.find((p) => p.id === current.id);
    if (saved) postRef.current = saved;
    if (editGenRef.current === gen) editorDirtyRef.current = false;
    void flushPlannerCloud(next);
    return next;
  }, []);

  useEffect(() => {
    registerOpenEditor(() => snapshotRef.current());
    return () => registerOpenEditor(null);
  }, []);

  function schedulePersistDraft() {
    editGenRef.current += 1;
    editorDirtyRef.current = true;
    window.clearTimeout(persistTimerRef.current);
    persistTimerRef.current = window.setTimeout(() => persistDraft(), 500);
  }

  async function applySuggestion(value: EditValue) {
    const current = postRef.current;
    if (!current || current.status === "published" || !mounted.current || !noteRef.current) {
      throw new Error("当前笔记已无法编辑。");
    }
    setGenError(null);
    let stamp = current.draft?.coverUpdatedAt;
    if (value.kind === "cover") {
      setBusy(true);
      try {
        if (value.image) stamp = await persistCoverImage(current.id, value.image);
        else {
          await deleteCoverImage(current.id, true);
          stamp = new Date().toISOString();
        }
      } finally {
        setBusy(false);
      }
    }
    const live = postRef.current;
    if (!mounted.current || live?.id !== current.id || live.status === "published") {
      throw new Error("笔记已切换。");
    }
    window.clearTimeout(persistTimerRef.current);
    const original = noteRef.current;
    if (value.kind === "body") recordBody(original.body, value.body, false);
    const next = value.kind === "body"
      ? { ...original, body: value.body, tags: value.tags?.length ? value.tags : original.tags }
      : value.kind === "titles"
        ? { ...original, titles: value.titles }
        : value.kind === "tags"
          ? { ...original, tags: value.tags }
          : original;
    const index = value.kind === "titles" ? value.titleIndex : titleIndexRef.current;
    const prompt = value.kind === "cover" ? value.prompt : coverPromptRef.current;
    const edited = value.kind === "body" ? value.userEdited : bodyTouchedRef.current;
    const saved = saveDraft(current.id, {
      titles: next.titles, body: next.body, tags: next.tags, titleIndex: index,
      extra: draftExtraRef.current, coverPrompt: prompt, userEdited: edited,
      hasCover: value.kind === "cover" ? !!value.image : !!(resultUrlRef.current || live.draft?.hasCover),
      coverUpdatedAt: stamp,
    }).posts.find((p) => p.id === current.id);
    if (!saved?.draft) throw new Error("笔记未保存。");
    postRef.current = saved;
    editorDirtyRef.current = false;
    bodyTouchedRef.current = edited;
    noteRef.current = next;
    titleIndexRef.current = index;
    coverPromptRef.current = prompt;
    setNote(next);
    setTitleIndex(index);
    setCoverPrompt(prompt);
    if (value.kind === "body" && value.insightIds?.length) {
      markInsightsInBody(current.id, value.insightIds);
      setPickedInsights([]);
    }
    setBodyHint(null);
    setJustGenerated(false);
    return saved.draft;
  }

  async function persistAndClose() {
    setSaving(true);
    try {
      persistDraft();
      if (user) await flushPlannerCloud();
      onClose?.();
    } catch (err) {
      setGenError(err instanceof Error ? err.message : "未保存，请重试。");
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    const onPageHide = () => {
      persistDraft();
    };
    const onVis = () => {
      if (document.visibilityState === "hidden") persistDraft();
    };
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("beforeunload", onPageHide);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearTimeout(persistTimerRef.current);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("beforeunload", onPageHide);
      document.removeEventListener("visibilitychange", onVis);
      persistDraft();
    };
  }, [persistDraft]);

  const selectedTitle =
    note?.titles[titleIndex] ?? note?.titles[0] ?? post?.titleHint ?? "";
  const history = bodyHistory.postId === post?.id ? bodyHistory : null;
  const bodyText = note?.body ?? "";
  const atTop = !!history && bodyText === history.stack[history.index];
  const canUndoBody = !!history && (history.index > 0 || !atTop);
  const canRedoBody = !!history && atTop && history.index < history.stack.length - 1;
  const suggestedInsights =
    post && post.status !== "published"
      ? recommendInsightsForPost(state.insights, post, state.posts, note?.body ?? "")
      : [];

  function updateTitle(index: number, value: string, composing = false) {
    const prev = noteRef.current;
    if (!prev) return;
    const current = prev.titles[index] ?? "";
    const next = limitTitleInput(current, value, composing);
    if (next === current) return;
    noteRef.current = { ...prev, titles: prev.titles.map((t, i) => i === index ? next : t) };
    setNote(noteRef.current);
    schedulePersistDraft();
  }

  /** Remember a body change so it can be undone. Typing within 0.8s collapses into one step. */
  function recordBody(before: string, after: string, coalesce: boolean) {
    const id = postRef.current?.id;
    if (!id || before === after) return;
    setBodyHistory((h) => {
      const base = h.postId === id ? h : { postId: id, stack: [before], index: 0, at: 0 };
      const stack = base.stack.slice(0, base.index + 1);
      if (stack[stack.length - 1] !== before) stack.push(before);
      const now = Date.now();
      if (coalesce && stack.length > 1 && now - base.at < 800) stack[stack.length - 1] = after;
      else stack.push(after);
      const kept = stack.slice(-BODY_HISTORY_LIMIT);
      return { postId: id, stack: kept, index: kept.length - 1, at: coalesce ? now : 0 };
    });
  }

  function setBodyText(value: string) {
    const prev = noteRef.current;
    if (!prev) return;
    bodyTouchedRef.current = true;
    noteRef.current = { ...prev, body: value };
    setNote(noteRef.current);
    schedulePersistDraft();
  }

  function updateBody(value: string) {
    const before = noteRef.current?.body ?? "";
    setBodyText(value);
    recordBody(before, value, true);
  }

  function stepBody(direction: -1 | 1) {
    const current = noteRef.current?.body;
    if (!post || current === undefined || !history) return;
    let { stack, index } = history;
    if (current !== stack[index]) {
      // The text changed outside the history (e.g. another device). Keep it as a step.
      stack = [...stack.slice(0, index + 1), current];
      index = stack.length - 1;
    }
    const target = index + direction;
    if (target < 0 || target >= stack.length) return;
    setBodyHistory({ postId: post.id, stack, index: target, at: 0 });
    setBodyText(stack[target]);
  }

  function clearBody() {
    const current = noteRef.current?.body ?? "";
    if (!current) return;
    setBodyText("");
    recordBody(current, "", false);
  }

  function trackSelection(el: HTMLTextAreaElement) {
    const { selectionStart: start, selectionEnd: end } = el;
    assistant.current?.select(end > start ? { start, end } : null);
  }

  function selectTitle(index: number) {
    if (index === titleIndex) return;
    titleIndexRef.current = index;
    setTitleIndex(index);
    schedulePersistDraft();
  }

  function runGenerateCopy() {
    if (!post || !note || bodyBusy) return;
    const extra = "";
    const preserve = false;
    assistant.current?.suggest("body", "按当前标题生成正文", async () => {
      if (!(await requireAuth())) throw new Error("免费次数已用完，登录后可继续生成。");
      setBodySeed(bodySeed + 1);
      const series = earlierNotesInCollection(post, state.posts, state.collections);
      const collectionName = post.collectionId
        ? state.collections.find((c) => c.id === post.collectionId)?.name
        : series?.name;
      const { note: generated, result } = await generateNoteBodyForPost(
        post, state.persona, extra, selectedTitle, bodySeed + 1,
        note.titles, note.body, preserve, series, collectionName,
      );
      if (result.source === "local") {
        setBodyHint(result.loginRequired
          ? `${result.error} 这次先用了本地模板。`
          : result.error || "本次使用了本地模板。");
      }
      return { kind: "body", body: result.body, userEdited: preserve, tags: generated.tags };
    });
  }

  function polishPickedInsights() {
    if (!post || !note || bodyBusy) return;
    const chosen = suggestedInsights.filter((item) => pickedInsights.includes(item.id));
    if (!chosen.length) return;
    assistant.current?.suggest("body", `把选中的 ${chosen.length} 条灵感润色进正文`, async () => {
      const body = await polishInsightsIntoBody({
        persona: state.persona,
        title: selectedTitle,
        titles: note.titles,
        body: note.body,
        insights: chosen.map((item) => item.text),
      });
      return { kind: "body", body, userEdited: true, insightIds: chosen.map((item) => item.id) };
    });
  }

  function regenerateTitles() {
    if (!post) return;
    assistant.current?.suggest("titles", "换一批更具体、更想点开的标题", undefined, async () => {
      setTitleSeed(titleSeed + 1);
      const titles = generateTitleCandidates(post, state.persona, titleSeed + 1);
      return { kind: "titles", titles, titleIndex: 0 };
    });
  }

  function regenerateTags() {
    if (!post || !note) return;
    const collectionName = post.collectionId
      ? state.collections.find((c) => c.id === post.collectionId)?.name
      : undefined;
    assistant.current?.suggest("tags", "根据当前人设、标题和正文换一组更容易搜到的标签", undefined, async () => {
      // Only reached when the model call fails: same rules, built locally.
      const tags = buildLocalNoteTags({
        persona: state.persona,
        post,
        title: selectedTitle,
        body: note.body,
        angle: post.angle,
        collectionName,
      });
      return { kind: "tags", tags };
    });
  }

  function generateCover() {
    assistant.current?.suggest("cover", coverPrompt.trim() || "按当前笔记生成封面");
  }

  if (!post || !note) {
    return (
      <div className="space-y-4">
        {onClose ? (
          <div className="app-toolbar sticky top-2 z-20 flex items-center gap-3 rounded-2xl px-3 py-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-9 rounded-full border-[var(--ink)]/20 bg-white/70 px-4"
              disabled={saving || busy}
              onClick={() => void persistAndClose()}
            >
              ← 返回笔记日历
            </Button>
          </div>
        ) : null}
        <div className="empty-panel rounded-2xl px-6 py-12 text-center text-sm text-[var(--ink-soft)]">
          先在「笔记日历」里点选一篇笔记，再回来生成文案与封面图。
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <CoverKeysModal
        open={keysModalOpen}
        onClose={() => setKeysModalOpen(false)}
      />
      {onClose ? (
        <div className="app-toolbar sticky top-2 z-20 flex items-center justify-between gap-3 rounded-2xl px-3 py-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-9 rounded-full border-[var(--ink)]/20 bg-white/70 px-4"
            disabled={saving || busy}
            onClick={() => void persistAndClose()}
          >
            ← 返回日历
          </Button>
          {post.status === "published" ? (
            <p className="truncate pr-2 text-sm text-[var(--ink-soft)]">
              成稿预览{post.publishedAt ? ` · ${post.publishedAt}` : ""}
            </p>
          ) : (
            <>
              <p className="hidden truncate text-sm text-[var(--ink-soft)] sm:block">
                {user ? "草稿自动保存并同步" : "草稿自动保存在本机"}
              </p>
              <Button
                type="button"
                size="sm"
                className="h-9 rounded-full bg-[var(--coral)] px-4 text-white hover:bg-[var(--coral-deep)]"
                disabled={saving || busy}
                onClick={() => void persistAndClose()}
              >
                {saving ? "保存中…" : "保存并返回"}
              </Button>
            </>
          )}
        </div>
      ) : null}
      {post.status === "published" ? (
        <>
        <div className="studio-shell rounded-2xl p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs text-[var(--coral)]">
                已发布成稿
                {post.publishedAt ? ` · ${post.publishedAt}` : ""}
                {" · "}
                第{post.week}周 · {phaseLabel(post.phase, state.persona)} ·{" "}
                {pillarLabel(post.pillar)}
              </p>
              <h3 className="font-display mt-1 text-lg text-[var(--ink)]">
                {selectedTitle || post.titleHint}
              </h3>
            </div>
            <CopyBtn text={formatFullNote(note, titleIndex)} label="复制整篇" />
          </div>
          {resultUrl ? (
            <div className="mt-4 overflow-hidden rounded-2xl border border-[var(--line)] bg-[#fffdfb]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={resultUrl}
                alt="封面"
                className="mx-auto max-h-[480px] w-full object-contain"
              />
            </div>
          ) : null}
          <pre className="mt-4 whitespace-pre-wrap rounded-2xl border border-[var(--line)] bg-[#fffdfb] p-4 text-sm leading-7 text-[var(--ink)]">
            {note.body || "这篇还没有保存正文。"}
          </pre>
          {note.tags.length ? (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {note.tags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-full border border-[var(--coral)]/20 bg-[var(--blush)]/55 px-2.5 py-0.5 text-xs text-[var(--coral-deep)]"
                >
                  {tag}
                </span>
              ))}
              <CopyBtn text={note.tags.join(" ")} label="复制标签" />
            </div>
          ) : null}
        </div>
        <CollectionPicker
          postId={post.id}
          onOpenPost={(id) => {
            persistDraft();
            onOpenPost?.(id);
          }}
        />
        </>
      ) : (
        <>
      <div className="grid gap-4 pb-6 lg:grid-cols-[minmax(0,1fr)_minmax(340px,38%)] lg:items-start">
      <div className="min-w-0 space-y-4">
      <div className="studio-shell rounded-2xl p-5">
        <div className="mb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-display text-base text-[var(--ink)]">
              <span className="ink-underline">标题备选</span>
            </h4>
            <div className="flex shrink-0 items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 rounded-full border-[var(--ink)]/20 bg-white/70 px-3 text-xs"
                disabled={busy || bodyBusy}
                onClick={regenerateTitles}
              >
                <RefreshCw className="size-3.5" />
                重新生成标题
              </Button>
              <CopyBtn text={formatFullNote(note, titleIndex)} label="复制整篇" />
            </div>
          </div>
          <p className="mt-0.5 text-xs text-[var(--ink-soft)]">
            点圆点选用标题，不会改动正文。每个标题最多 20 个字。
          </p>
        </div>
        <ul className="divide-y divide-[var(--line)]">
          {note.titles.map((t, i) => (
            <li key={i}>
              <div
                className={`flex items-center gap-1 rounded-xl py-1 pr-2 ${
                  titleIndex === i ? "bg-[var(--blush)]/45" : ""
                }`}
              >
                <button
                  type="button"
                  aria-label={`选用标题 ${i + 1}`}
                  onClick={() => selectTitle(i)}
                  className="flex size-10 shrink-0 items-center justify-center"
                >
                  <span
                    className={`size-4 rounded-full border ${
                      titleIndex === i
                        ? "border-[var(--coral)] bg-[var(--coral)]"
                        : "border-[var(--ink-soft)]/40 bg-white"
                    }`}
                  />
                </button>
                <Input
                  value={t}
                  aria-label={`标题 ${i + 1}`}
                  onCompositionStart={() => {
                    titleComposingRef.current = true;
                  }}
                  onCompositionEnd={(e) => {
                    titleComposingRef.current = false;
                    updateTitle(i, e.currentTarget.value);
                  }}
                  onChange={(e) =>
                    updateTitle(i, e.target.value, titleComposingRef.current)
                  }
                  onBlur={() => persistDraft()}
                  className="h-10 min-w-0 flex-1 border-0 bg-transparent shadow-none touch-manipulation focus-visible:ring-0"
                />
                <span
                  className={`w-11 shrink-0 text-right text-xs tabular-nums ${
                    titleChars(t).length > TITLE_MAX_CHARS
                      ? "text-[var(--danger)]"
                      : "text-[var(--ink-soft)]"
                  }`}
                >
                  {titleChars(t).length}/{TITLE_MAX_CHARS}
                </span>
              </div>
            </li>
          ))}
        </ul>
      </div>

      <div className="studio-shell rounded-2xl p-5">
        <div className="flex items-start gap-3.5">
          <PersonaStamp presetId={state.persona.presetId} size="md" tape className="mt-0.5" />
          <div className="min-w-0 flex-1">
            <p className="text-xs text-[var(--coral)]">
              第{post.week}周 · {phaseLabel(post.phase, state.persona)} ·{" "}
              {pillarLabel(post.pillar)}
            </p>
            <h3 className="font-display mt-1 text-lg text-[var(--ink)]">
              {selectedTitle || post.titleHint}
            </h3>
          </div>
        </div>

        {suggestedInsights.length ? (
          <div className="mt-4 rounded-2xl border border-[var(--line)] bg-[#fffdfb] p-3">
            <p className="text-sm text-[var(--ink)]">推荐灵感</p>
            <p className="mt-0.5 text-xs text-[var(--ink-soft)]">生成正文不会自动用上灵感。勾选想写进这篇的，再点按钮润色进正文。</p>
            <ul className="mt-2 space-y-1.5">
              {suggestedInsights.map((item) => (
                <li key={item.id}>
                  <label className="flex cursor-pointer gap-2 text-sm leading-6 text-[var(--ink)]">
                    <input
                      type="checkbox"
                      className="mt-1.5 accent-[var(--coral)]"
                      checked={pickedInsights.includes(item.id)}
                      disabled={bodyBusy || busy}
                      onChange={(e) =>
                        setPickedInsights((prev) =>
                          e.target.checked ? [...prev, item.id] : prev.filter((id) => id !== item.id),
                        )
                      }
                    />
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-2 [overflow-wrap:anywhere]">{item.text}</span>
                      <span className="block text-xs text-[var(--ink-soft)]">{item.reason}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            <Button
              type="button"
              variant="outline"
              className="mt-2 h-9 gap-2 rounded-full border-[var(--ink)]/20 bg-white/70 px-4"
              disabled={bodyBusy || busy || !pickedInsights.some((id) => suggestedInsights.some((item) => item.id === id))}
              onClick={polishPickedInsights}
            >
              <Sparkles className="size-3.5" />
              润色进正文
            </Button>
          </div>
        ) : null}

        <Button
          type="button"
          className="mt-4 h-10 gap-2 rounded-full bg-[var(--coral)] px-5 text-white hover:bg-[var(--coral-deep)]"
          disabled={bodyBusy || busy}
          onClick={runGenerateCopy}
        >
          <Sparkles className="size-4" />
          {bodyBusy ? "生成中…" : justGenerated ? "重新生成正文" : "生成正文"}
        </Button>

      <div className="mb-3 mt-6 flex items-center justify-between">
          <h4 className="font-display text-base text-[var(--ink)]">
            <span className="ink-underline">正文</span>
          </h4>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-label="撤回正文"
              disabled={!canUndoBody || bodyBusy || busy}
              onClick={() => stepBody(-1)}
              className="h-8 rounded-full border-[var(--ink)]/20 bg-white/70 px-3 text-xs"
            >
              <Undo2 className="size-3.5" />
              撤回
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-label="重做正文"
              disabled={!canRedoBody || bodyBusy || busy}
              onClick={() => stepBody(1)}
              className="h-8 rounded-full border-[var(--ink)]/20 bg-white/70 px-3 text-xs"
            >
              <Redo2 className="size-3.5" />
              重做
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-label="清空正文"
              disabled={!note.body || bodyBusy || busy}
              onClick={() => clearBody()}
              className="h-8 rounded-full border-[var(--ink)]/20 bg-white/70 px-3 text-xs"
            >
              <Eraser className="size-3.5" />
              清空
            </Button>
            <CopyBtn text={note.body} />
          </div>
        </div>
        {bodyHint ? (
          <p className="mb-2 text-xs text-[var(--coral)]">{bodyHint}</p>
        ) : justGenerated ? (
          <p className="mb-2 text-xs text-[var(--coral)]">
            已按当前标题重写正文
          </p>
        ) : null}
        {bodyBusy && !note.body ? (
          <div className="rounded-2xl border border-[var(--line)] bg-[#fffdfb] p-4 text-sm leading-7 text-[var(--ink-soft)]">
            模型正在写正文，稍等几秒…
          </div>
        ) : (
          <Textarea
            id="note-body"
            aria-label="笔记正文"
            value={note.body}
            onSelect={(e) => trackSelection(e.currentTarget)}
            onMouseUp={(e) => trackSelection(e.currentTarget)}
            onKeyUp={(e) => trackSelection(e.currentTarget)}
            onChange={(e) => updateBody(e.target.value)}
            onBlur={(e) => {
              if (e.currentTarget.selectionStart !== e.currentTarget.selectionEnd) {
                trackSelection(e.currentTarget);
              }
              persistDraft();
            }}
            onFocus={(e) => keepEditableInView(e.currentTarget)}
            disabled={bodyBusy}
            enterKeyHint="enter"
            className="notebook-ruled field-sizing-fixed min-h-72 max-h-[min(28rem,64svh)] scroll-mt-24 overflow-y-auto overscroll-contain rounded-2xl border-[var(--line-strong)] p-4 text-base leading-7 touch-manipulation md:min-h-96 md:max-h-[36rem]"
            placeholder="正文会出现在这里，也可以自己改。"
          />
        )}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {note.tags.map((tag) => (
            <span
              key={tag}
              className="rounded-full border border-[var(--coral)]/20 bg-[var(--blush)]/55 px-2.5 py-0.5 text-xs text-[var(--coral-deep)]"
            >
              {tag}
            </span>
          ))}
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 rounded-full border-[var(--ink)]/20 bg-white/70 px-2.5 text-xs"
            disabled={busy || bodyBusy}
            onClick={regenerateTags}
          >
            <RefreshCw className="size-3" />
            换一组标签
          </Button>
          <CopyBtn text={note.tags.join(" ")} label="复制标签" />
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
          <p className="mr-auto text-xs text-[var(--ink-soft)]">
            {post.draft?.userEdited
              ? "改过的正文会按现在这篇发布。"
              : "确认后按当前标题和正文发布。"}
          </p>
          <Button
            type="button"
            className="h-10 rounded-full bg-[var(--coral)] px-5 text-white hover:bg-[var(--coral-deep)]"
            disabled={busy || bodyBusy}
            onClick={() => setConfirmPublish(true)}
          >
            标为已发布（记下今天）
          </Button>
        </div>
      </div>

      <CollectionPicker
        postId={post.id}
        onOpenPost={(id) => {
          persistDraft();
          onOpenPost?.(id);
        }}
      />
      <div className="studio-shell rounded-2xl p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h4 className="font-display text-base text-[var(--ink)]">
            <span className="ink-underline">封面生图</span>
          </h4>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 rounded-full border-[var(--ink)]/20 bg-white/70 px-3 text-xs"
              disabled={busy || bodyBusy}
              onClick={generateCover}
            >
              <RefreshCw className="size-3.5" />
              换一张
            </Button>
            <CopyBtn
              text={coverPrompt.trim() || selectedTitle || post.titleHint}
              label="复制提示词"
            />
          </div>
        </div>

        <p className="mb-4 text-xs text-[var(--ink-soft)]">
          {hasCoverKey
            ? "已配置你的硅基流动 Key（登录后跨设备同步，只用你自己的额度）。"
            : localEnvReady
              ? "本机 .env.local 已有 Key，也可再填一把自己的。"
              : "生图需填写你自己的硅基流动 Key；登录后会同步到账号，不占用别人额度。"}{" "}
          <button
            type="button"
            className="text-[var(--coral-deep)] underline-offset-2 hover:underline"
            onClick={() => setKeysModalOpen(true)}
          >
            {hasCoverKey ? "修改 Key" : "配置 Key"}
          </button>
        </p>

        <div className="space-y-2">
          <Label htmlFor="cover-prompt" className="text-sm font-medium text-[var(--ink)]">
            图片提示词（可选）
          </Label>
          <Textarea
            id="cover-prompt"
            value={coverPrompt}
            onChange={(e) => {
              coverPromptRef.current = e.target.value;
              setCoverPrompt(e.target.value);
              schedulePersistDraft();
            }}
            onBlur={() => persistDraft()}
            onFocus={(e) => keepEditableInView(e.currentTarget)}
            className="field-sizing-fixed min-h-32 max-h-48 overflow-y-auto overscroll-contain rounded-2xl border-[var(--line)] bg-[#fffdfb] touch-manipulation"
            placeholder={coverPromptPlaceholderForPersona(state.persona)}
          />
        </div>

        <Button
          type="button"
          className="mt-4 h-10 w-full rounded-full bg-[var(--coral)] text-white hover:bg-[var(--coral-deep)] sm:w-auto sm:px-6"
          disabled={busy || bodyBusy}
          onClick={generateCover}
        >
          {busy ? "生成中…" : "生成封面"}
        </Button>
        {genError ? (
          <p className="mt-2 text-sm text-[var(--danger)]" role="alert">
            {genError}
          </p>
        ) : null}

        <div className="mt-4 overflow-hidden rounded-2xl border border-[var(--line)] bg-[#fffdfb]">
          {busy ? (
            <div className="px-4 py-16 text-center text-sm text-[var(--ink-soft)]">
              正在保存封面…
            </div>
          ) : resultUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={resultUrl}
              src={resultUrl}
              alt="生成的封面图"
              className="mx-auto max-h-[480px] w-full object-contain"
            />
          ) : (
            <div className="flex flex-col items-center gap-2 px-4 py-9 text-center text-sm text-[var(--ink-soft)]">
              <CoverCanvasSpotArt className="h-24 w-36" />
              <p>点「生成封面」即可出图</p>
            </div>
          )}
        </div>
      </div>

      </div>
      <EditorAssistant
        ref={assistant}
        post={post}
        state={state}
        draft={{
          body: note.body, titles: note.titles, titleIndex, tags: note.tags, extra: draftExtra,
          coverPrompt, hasCover: !!(resultUrl || post.draft?.hasCover),
          coverUpdatedAt: post.draft?.coverUpdatedAt, userEdited: post.draft?.userEdited,
        }}
        coverUrl={resultUrl}
        coverReady={coverReady}
        canGenerate={hasCoverKey || localEnvReady}
        configure={() => setKeysModalOpen(true)}
        disabled={busy || saving || bodyBusy}
        onApply={applySuggestion}
      />
      </div>

      <ConfirmDialog
        open={confirmPublish}
        title="确认发布？"
        message={"按你现在这篇的标题和正文发布，包括你改过的字。\n发布后日历里记为已发布，这篇不能再改。"}
        confirmLabel="确认发布"
        danger
        onConfirm={() => {
          window.clearTimeout(persistTimerRef.current);
          const published = publishDraft(post.id, {
            titles: note.titles,
            titleIndex,
            body: note.body,
            tags: note.tags,
            extra: draftExtra,
            coverPrompt,
            hasCover: Boolean(resultUrl) || Boolean(post.draft?.hasCover),
            userEdited:
              bodyTouchedRef.current || Boolean(post.draft?.userEdited),
          });
          const saved = published.posts.find((item) => item.id === post.id);
          if (saved) postRef.current = saved;
          void reflectPersonaFromNotes(published.persona, published.posts)
            .then((nextPersona) => {
              if (nextPersona) updatePersona(nextPersona);
            })
            .catch((err) => {
              console.error("persona reflect", err);
            });
          setConfirmPublish(false);
        }}
        onCancel={() => setConfirmPublish(false)}
      />
        </>
      )}
    </div>
  );
}
