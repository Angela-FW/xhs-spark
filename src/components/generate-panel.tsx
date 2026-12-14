"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Copy, ImageIcon, RefreshCw, Sparkles } from "lucide-react";
import { useAppStore } from "@/components/app-store";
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
import {
  earlierNotesInCollection,
  firstSeriesCoverPost,
} from "@/lib/collection-series";
import { collectDiaryCoverFacts, composeDiarySeriesCover } from "@/lib/diary-cover";
import { coverSeriesKind, RESTART_SERIES_PLATE } from "@/lib/restart-cover";
import { generateNoteBodyForPost } from "@/lib/note-ai";
import { reflectPersonaFromNotes } from "@/lib/persona-reflect";
import { generateCoverFromSeries, generateCoverImage } from "@/lib/cover-image";
import {
  loadCoverImageUrl,
  persistCoverImage,
  readCoverBlob,
} from "@/lib/cover-persist";
import {
  hasUsableCoverKeys,
  loadCoverKeys,
  toCoverCredentials,
  usesLocalCoverFallback,
} from "@/lib/cover-keys";
import {
  composeTypographicCover,
  extractCoverTextRequest,
  overlayCoverText,
  parseCoverBrief,
  shouldUseLocalTypographicCover,
} from "@/lib/cover-compose";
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

function coverFailureText(err: unknown, fallback: string): string {
  const message = err instanceof Error ? err.message : fallback;
  if (/load failed|failed to fetch|networkerror/i.test(message)) {
    return "图片已经生成，但手机浏览器没有读入这张图。请再点一次生成封面。";
  }
  return message || fallback;
}

function CopyBtn({ text, label }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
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

export function GeneratePanel({
  postId,
  onClose,
  onOpenPost,
}: {
  postId?: string | null;
  onClose?: () => void;
  onOpenPost?: (postId: string) => void;
}) {
  const { state, saveDraft, publishDraft, updatePersona } = useAppStore();
  const { requireAuth, user } = useAuth();
  const lookupId = postId ?? state.selectedPostId;
  const post =
    state.posts.find((p) => p.id === lookupId) ??
    state.workspaces.flatMap((w) => w.posts).find((p) => p.id === lookupId) ??
    null;
  const [draftExtra, setDraftExtra] = useState("");
  const [note, setNote] = useState<GeneratedNote | null>(null);
  const [titleIndex, setTitleIndex] = useState(0);
  const [titleSeed, setTitleSeed] = useState(0);
  const [bodySeed, setBodySeed] = useState(0);
  const [seed, setSeed] = useState(0);
  const [coverPrompt, setCoverPrompt] = useState("");
  const [resultUrl, setResultUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [bodyBusy, setBodyBusy] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  const [bodyHint, setBodyHint] = useState<string | null>(null);
  const [justGenerated, setJustGenerated] = useState(false);
  const [keysModalOpen, setKeysModalOpen] = useState(false);
  const [keysTick, setKeysTick] = useState(0);
  const [localEnvReady, setLocalEnvReady] = useState(false);
  const [pendingCoverSeed, setPendingCoverSeed] = useState<number | null>(null);
  const [confirmPublish, setConfirmPublish] = useState(false);
  const [saving, setSaving] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const bodyReqId = useRef(0);
  const requireAuthRef = useRef(requireAuth);
  const draftExtraRef = useRef(draftExtra);
  const coverPromptRef = useRef(coverPrompt);
  const noteRef = useRef(note);
  const postRef = useRef(post);
  const titleIndexRef = useRef(titleIndex);
  const titleComposingRef = useRef(false);
  const saveDraftRef = useRef(saveDraft);
  const insightsRef = useRef(state.insights);
  const personaRef = useRef(state.persona);
  const postsRef = useRef(state.posts);
  const collectionsRef = useRef(state.collections);
  const coverPersistRef = useRef(Promise.resolve());
  const coverBlobRef = useRef<Blob | null>(null);
  const coverCloudOkRef = useRef(false);
  const resultUrlRef = useRef(resultUrl);
  const persistTimerRef = useRef<number>(0);
  const editorDirtyRef = useRef(false);
  const editGenRef = useRef(0);
  const bodyTouchedRef = useRef(false);
  const appliedExtraRef = useRef("");
  const snapshotRef = useRef<() => OpenEditorSnapshot | null>(() => null);
  requireAuthRef.current = requireAuth;
  draftExtraRef.current = draftExtra;
  coverPromptRef.current = coverPrompt;
  noteRef.current = note;
  postRef.current = post;
  titleIndexRef.current = titleIndex;
  saveDraftRef.current = saveDraft;
  insightsRef.current = state.insights;
  personaRef.current = state.persona;
  postsRef.current = state.posts;
  collectionsRef.current = state.collections ?? [];
  resultUrlRef.current = resultUrl;
  const hasCoverKey = hasUsableCoverKeys();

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
    const persona = personaRef.current;
    setTitleSeed(0);
    setBodySeed(0);
    setSeed(0);
    setGenError(null);
    setBodyHint(null);
    setJustGenerated(false);
    setBodyBusy(false);
    const reqId = ++bodyReqId.current;
    editorDirtyRef.current = false;
    bodyTouchedRef.current = Boolean(currentPost?.draft?.userEdited);
    appliedExtraRef.current = currentPost?.draft?.extra ?? "";
    window.clearTimeout(persistTimerRef.current);

    if (currentPost?.draft?.body?.trim() && currentPost.draft) {
      const picked = readableTitleOptions(
        currentPost,
        persona,
        currentPost.draft.titles?.length
          ? currentPost.draft.titles
          : [currentPost.titleHint],
        currentPost.draft.titleIndex ?? 0,
      );
      setNote({
        titles: picked.titles,
        body: currentPost.draft.body,
        tags: currentPost.draft.tags ?? [],
        coverIdeas: [],
        coverPrompt: "",
      });
      setTitleIndex(picked.titleIndex);
      setDraftExtra(currentPost.draft.extra ?? "");
      if (picked.replaced && currentPost.status !== "published") {
        saveDraft(currentPost.id, {
          titles: picked.titles,
          titleIndex: picked.titleIndex,
          body: currentPost.draft.body,
          tags: currentPost.draft.tags ?? [],
          extra: currentPost.draft.extra,
          coverPrompt: currentPost.draft.coverPrompt,
          userEdited: currentPost.draft.userEdited,
        });
      }
      return;
    }

    if (currentPost?.status === "published") {
      const shell = generateNoteFromPost(
        currentPost,
        persona,
        currentPost.draft?.extra ?? "",
      );
      const picked = readableTitleOptions(
        currentPost,
        persona,
        currentPost.draft?.titles?.length ? currentPost.draft.titles : shell.titles,
        currentPost.draft?.titleIndex ?? 0,
      );
      setNote({
        ...shell,
        titles: picked.titles,
        body: currentPost.draft?.body ?? "",
        tags: currentPost.draft?.tags ?? shell.tags,
      });
      setTitleIndex(picked.titleIndex);
      setDraftExtra(currentPost.draft?.extra ?? "");
      return;
    }

    if (!currentPost) {
      setNote(null);
      setTitleIndex(0);
      setDraftExtra("");
      return;
    }

    const shell = generateNoteFromPost(
      currentPost,
      persona,
      currentPost.draft?.extra ?? "",
    );
    const picked = readableTitleOptions(
      currentPost,
      persona,
      currentPost.draft?.titles?.length ? currentPost.draft.titles : shell.titles,
      currentPost.draft?.titleIndex ?? 0,
    );
    const keepTitles = picked.titles;
    setNote({ ...shell, titles: keepTitles, body: "" });
    setTitleIndex(picked.titleIndex);
    setDraftExtra(currentPost.draft?.extra ?? "");
    setBodyBusy(true);
    setBodyHint("正在用模型生成正文…");

    const title =
      keepTitles[picked.titleIndex] ??
      keepTitles[0] ??
      currentPost.titleHint;
    const extra = currentPost.draft?.extra ?? "";
    const targetPost = currentPost;
    const insightFacts = insightsRef.current.map((i) => ({
      id: i.id,
      raw: i.raw,
      polished: i.polished,
      assignedPostIds: i.assignedPostIds,
    }));
    const series = earlierNotesInCollection(
      targetPost,
      postsRef.current,
      collectionsRef.current ?? [],
    );

    void (async () => {
      if (!(await requireAuthRef.current())) {
        if (reqId !== bodyReqId.current) return;
        setNote({ ...shell, titles: keepTitles });
        setBodyBusy(false);
        setBodyHint("未登录，暂用本地草稿；登录后可点「生成正文」用模型重写");
        return;
      }
      try {
        const { note: next, result } = await generateNoteBodyForPost(
          targetPost,
          persona,
          draftExtraRef.current || extra,
          title,
          0,
          keepTitles,
          undefined,
          insightFacts,
          false,
          series,
        );
        if (reqId !== bodyReqId.current) return;
        setNote(next);
        setJustGenerated(true);
        if (targetPost.status !== "published") {
          bodyTouchedRef.current = false;
          appliedExtraRef.current = draftExtraRef.current;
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
    const titles = draft.titles?.length ? draft.titles : null;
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
    const nextTitleIndex = draft.titleIndex ?? 0;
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
  }, [post, incomingDraftKey, bodyBusy]);

  useEffect(() => {
    setCoverPrompt(post?.draft?.coverPrompt ?? "");
    resultUrlRef.current = null;
    coverBlobRef.current = null;
    coverCloudOkRef.current = false;
    setResultUrl(null);
    if (!post?.id) return;
    const postId = post.id;
    let cancelled = false;
    void loadCoverImageUrl(postId)
      .then((url) => {
        if (cancelled) {
          if (url?.startsWith("blob:")) URL.revokeObjectURL(url);
          return;
        }
        if (url) {
          resultUrlRef.current = url;
          setResultUrl(url);
        }
      })
      .catch((err) => {
        console.error("load cover failed", err);
      });
    return () => {
      cancelled = true;
    };
  }, [post?.id]);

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
  snapshotRef.current = readSnapshot;

  const persistDraft = useCallback(() => {
    const current = postRef.current;
    const snap = snapshotRef.current();
    if (!current || !snap) return;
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

  function writeCoverDraft(
    postId: string,
    hasCover = true,
    coverUpdatedAt?: string,
  ) {
    const current = postRef.current;
    const currentNote = noteRef.current;
    if (!currentNote || !current || current.status === "published") return;
    return saveDraftRef.current(postId, {
      titles: currentNote.titles,
      titleIndex: titleIndexRef.current,
      body: currentNote.body,
      tags: currentNote.tags,
      extra: draftExtraRef.current,
      coverPrompt: coverPromptRef.current,
      hasCover,
      coverUpdatedAt,
    });
  }

  function rememberCover(postId: string, url: string) {
    coverCloudOkRef.current = false;
    const task = (async () => {
      let blob = coverBlobRef.current;
      if (!blob) {
        blob = await readCoverBlob(url);
        coverBlobRef.current = blob;
      }
      const updatedAt = await persistCoverImage(postId, blob);
      coverCloudOkRef.current = true;
      writeCoverDraft(postId, true, updatedAt);
    })().catch((err) => {
      coverCloudOkRef.current = false;
      console.error("persist cover failed", err);
      setGenError(
        err instanceof Error
          ? err.message
          : "封面已生成，但保存失败，离开后可能丢失",
      );
      throw err;
    });
    coverPersistRef.current = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  }

  async function showGeneratedCover(postId: string, url: string, knownBlob?: Blob) {
    coverCloudOkRef.current = false;
    if (resultUrlRef.current?.startsWith("blob:") && resultUrlRef.current !== url) {
      URL.revokeObjectURL(resultUrlRef.current);
    }
    resultUrlRef.current = url;
    setResultUrl(url);
    try {
      const blob = knownBlob ?? (await readCoverBlob(url));
      coverBlobRef.current = blob;
      void rememberCover(postId, url);
    } catch (err) {
      console.error("read generated cover", err);
      setGenError("封面已经生成，显示在下面。若离开页面后丢了，再点一次生成封面。");
    }
  }

  async function persistAndClose(opts?: { requireCloud?: boolean }) {
    persistDraft();
    const current = postRef.current;
    const requireCloud = opts?.requireCloud ?? Boolean(user);
    setSaving(true);
    try {
      await coverPersistRef.current;
      if (current && coverBlobRef.current && !coverCloudOkRef.current) {
        const updatedAt = await persistCoverImage(
          current.id,
          coverBlobRef.current,
        );
        coverCloudOkRef.current = true;
        writeCoverDraft(current.id, true, updatedAt);
      }
    } catch (err) {
      console.error("persist cover failed", err);
      setGenError(
        err instanceof Error
          ? err.message
          : "封面未同步到云端，请检查网络后重试",
      );
      if (requireCloud) return;
    } finally {
      setSaving(false);
    }
    onClose?.();
  }

  useEffect(() => {
    const onPageHide = () => {
      persistDraft();
      const current = postRef.current;
      const blob = coverBlobRef.current;
      if (current && blob && !coverCloudOkRef.current) {
        void persistCoverImage(current.id, blob).then((updatedAt) => {
          coverCloudOkRef.current = true;
          writeCoverDraft(current.id, true, updatedAt);
        });
      }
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

  function updateTitle(index: number, value: string, composing = false) {
    let changed = false;
    setNote((prev) => {
      if (!prev) return prev;
      const current = prev.titles[index] ?? "";
      const next = limitTitleInput(current, value, composing);
      if (!composing && next === current) return prev;
      changed = true;
      const updated = {
        ...prev,
        titles: prev.titles.map((t, i) => (i === index ? next : t)),
      };
      noteRef.current = updated;
      return updated;
    });
    if (!changed) return;
    editorDirtyRef.current = true;
    schedulePersistDraft();
  }

  function updateBody(value: string) {
    editorDirtyRef.current = true;
    bodyTouchedRef.current = true;
    setNote((prev) => {
      if (!prev) return prev;
      const next = { ...prev, body: value };
      noteRef.current = next;
      return next;
    });
    schedulePersistDraft();
  }

  async function applyBodyForTitle(
    title: string,
    nextBodySeed: number,
    preserveUserEdit = false,
  ) {
    if (!post) return;
    if (!(await requireAuth())) return;
    const extra = draftExtraRef.current;
    const currentNote = noteRef.current;
    const previousBody = currentNote?.body?.trim() || undefined;
    const keepUserText = Boolean(preserveUserEdit && previousBody);
    const insightFacts = insightsRef.current.map((i) => ({
      id: i.id,
      raw: i.raw,
      polished: i.polished,
      assignedPostIds: i.assignedPostIds,
    }));
    const series = earlierNotesInCollection(
      post,
      state.posts,
      state.collections ?? [],
    );
    if (currentNote) {
      saveDraft(post.id, {
        titles: currentNote.titles,
        titleIndex,
        body: currentNote.body,
        tags: currentNote.tags,
        extra,
        coverPrompt: coverPromptRef.current,
        userEdited: bodyTouchedRef.current,
      });
    }
    const reqId = ++bodyReqId.current;
    setBodyBusy(true);
    setBodyHint(keepUserText ? "正在把补充写进正文…" : "正在生成正文…");
    setGenError(null);
    try {
      const { note: next, result } = await generateNoteBodyForPost(
        post,
        state.persona,
        extra,
        title,
        nextBodySeed,
        currentNote?.titles,
        previousBody,
        insightFacts,
        keepUserText,
        series,
      );
      if (reqId !== bodyReqId.current) return;
      noteRef.current = next;
      editorDirtyRef.current = false;
      setNote(next);
      setJustGenerated(true);
      bodyTouchedRef.current = keepUserText;
      appliedExtraRef.current = extra;
      const savedState = saveDraft(post.id, {
        titles: next.titles,
        titleIndex,
        body: next.body,
        tags: next.tags,
        extra,
        coverPrompt: coverPromptRef.current,
        userEdited: keepUserText,
      });
      const savedPost = savedState.posts.find((item) => item.id === post.id);
      if (savedPost) postRef.current = savedPost;
      const followed =
        series?.sections?.length && result.source === "ai"
          ? `，并沿用「${series.name}」的章节`
          : series && result.source === "ai"
            ? `，并接上合集「${series.name}」`
            : "";
      if (keepUserText && result.source === "local") {
        setBodyHint(result.error || "没能把补充写进去，已保留你改过的正文");
      } else if (keepUserText) {
        setBodyHint(`已把补充写进正文，你改过的内容还在${followed}`);
      } else if (result.source === "ai") {
        setBodyHint(
          result.attempts > 1
            ? `已用模型生成（第 ${result.attempts} 次成功）${followed}`
            : `已用模型生成${followed}`,
        );
      } else {
        setBodyHint(
          `模型连续 ${result.attempts} 次失败，已改用本地模板${
            series ? "，没能接上合集前文" : ""
          }${result.error ? `：${result.error}` : ""}`,
        );
      }
      window.setTimeout(() => {
        bodyRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 50);
    } finally {
      if (reqId === bodyReqId.current) setBodyBusy(false);
    }
  }

  function selectTitle(index: number) {
    if (!post || !note) {
      setTitleIndex(index);
      return;
    }
    if (index === titleIndex) return;
    const title = note.titles[index] ?? selectedTitle;
    setTitleIndex(index);
    const nextBodySeed = bodySeed + 1;
    setBodySeed(nextBodySeed);
    void applyBodyForTitle(title, nextBodySeed);
  }

  function runGenerateCopy() {
    if (!post || bodyBusy) return;
    const extra = draftExtraRef.current.trim();
    const preserve =
      (bodyTouchedRef.current || Boolean(post.draft?.userEdited)) &&
      Boolean(noteRef.current?.body?.trim()) &&
      Boolean(extra) &&
      extra !== appliedExtraRef.current.trim();
    const nextBodySeed = bodySeed + 1;
    setBodySeed(nextBodySeed);
    void applyBodyForTitle(selectedTitle, nextBodySeed, preserve);
  }

  function regenerateTitles() {
    if (!post) return;
    setTitleSeed((prevSeed) => {
      const nextSeed = prevSeed + 1;
      setNote((prev) => {
        if (!prev) return prev;
        // Do not pin the current title — otherwise #1 never changes and
        // several template slots ignore seed, so only #2 appears to refresh.
        const titles = generateTitleCandidates(post, state.persona, nextSeed);
        const next = { ...prev, titles };
        noteRef.current = next;
        return next;
      });
      setTitleIndex(0);
      titleIndexRef.current = 0;
      return nextSeed;
    });
    schedulePersistDraft();
  }

  async function generateCover(nextSeed?: number) {
    if (!post) return;
    if (!(await requireAuth())) return;
    setGenError(null);

    const userPrompt = coverPromptRef.current.trim();
    persistDraft();
    if (!userPrompt && !note?.body && !selectedTitle) {
      setGenError("请先生成正文，或填写提示词");
      return;
    }

    const textReq = extractCoverTextRequest(
      userPrompt,
      selectedTitle || post.titleHint,
    );

    const collectionName =
      (state.collections ?? []).find((item) => item.id === post.collectionId)?.name || "";
    const seriesKind = coverSeriesKind(
      post,
      selectedTitle || post.titleHint,
      collectionName,
      userPrompt,
    );
    if (seriesKind === "diary") {
      setBusy(true);
      try {
        const facts = collectDiaryCoverFacts({
          post,
          posts: state.posts,
          persona: state.persona,
          title: selectedTitle || post.titleHint,
          body: note?.body || "",
          extra: draftExtra,
          coverPrompt: userPrompt,
        });
        const made = await composeDiarySeriesCover(facts);
        await showGeneratedCover(post.id, made.url, made.blob);
      } catch (err) {
        setGenError(coverFailureText(err, "封面排版失败"));
      } finally {
        setBusy(false);
      }
      return;
    }

    let seriesBlob: Blob | null = null;
    if (seriesKind === "restart") {
      setBusy(true);
      try {
        const plate = await fetch(RESTART_SERIES_PLATE);
        if (plate.ok) seriesBlob = await plate.blob();
      } catch (err) {
        console.error("restart plate", err);
      }
      if (!seriesBlob) setBusy(false);
    } else if (seriesKind === "free") {
      const referencePost = firstSeriesCoverPost(post, state.posts);
      if (referencePost) {
        setBusy(true);
        try {
          const refUrl = await loadCoverImageUrl(referencePost.id);
          if (refUrl) {
            try {
              seriesBlob = await readCoverBlob(refUrl);
            } finally {
              if (refUrl.startsWith("blob:")) URL.revokeObjectURL(refUrl);
            }
          }
        } catch (err) {
          console.error("series cover", err);
        }
        if (!seriesBlob) setBusy(false);
      }
    }

    if (!seriesBlob && shouldUseLocalTypographicCover(userPrompt)) {
      setBusy(true);
      try {
        const url = await composeTypographicCover(parseCoverBrief(userPrompt));
        await showGeneratedCover(post.id, url);
      } catch (err) {
        setGenError(coverFailureText(err, "封面排版失败"));
      } finally {
        setBusy(false);
      }
      return;
    }

    const creds = toCoverCredentials(loadCoverKeys());
    if (!hasUsableCoverKeys(creds) && !localEnvReady) {
      setBusy(false);
      setPendingCoverSeed(nextSeed ?? null);
      setKeysModalOpen(true);
      return;
    }

    const useSeed = nextSeed ?? (seed || Date.now() % 100000);
    setSeed(useSeed);
    setBusy(true);

    try {
      const coverOptions = {
        seed: useSeed,
        title: selectedTitle || post.titleHint,
        noteBody: note?.body,
        userPrompt: userPrompt || undefined,
        persona: state.persona,
        credentials: creds,
      };
      let url = seriesBlob
        ? await generateCoverFromSeries(post, seriesBlob, coverOptions)
        : await generateCoverImage(post, coverOptions);
      if (textReq.lines.length > 0) {
        const withText = await overlayCoverText(url, textReq.lines);
        if (withText !== url && url.startsWith("blob:")) URL.revokeObjectURL(url);
        url = withText;
      }
      await showGeneratedCover(post.id, url);
    } catch (err) {
      setGenError(coverFailureText(err, "生图失败"));
    } finally {
      setBusy(false);
    }
  }

  if (!post || !note) {
    return (
      <div className="space-y-4">
        {onClose ? (
          <div className="studio-shell sticky top-2 z-20 -mt-2 flex items-center gap-3 rounded-2xl p-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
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

  const seriesKind = coverSeriesKind(
    post,
    selectedTitle || post.titleHint,
    (state.collections ?? []).find((item) => item.id === post.collectionId)?.name || "",
    coverPrompt,
  );

  return (
    <div className="space-y-4">
      <CoverKeysModal
        open={keysModalOpen}
        onClose={() => {
          setKeysModalOpen(false);
          setPendingCoverSeed(null);
        }}
        onConfigured={() => {
          const seedToUse = pendingCoverSeed;
          setPendingCoverSeed(null);
          void generateCover(seedToUse ?? undefined);
        }}
      />
      {onClose ? (
        <div className="studio-shell sticky top-2 z-20 -mt-2 flex items-center justify-between gap-3 rounded-2xl p-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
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
              <p className="truncate text-sm text-[var(--ink-soft)]">
                {user ? "保存后同步到云端（含封面）" : "关闭时自动保存草稿"}
              </p>
              <Button
                type="button"
                size="sm"
                className="bg-[var(--coral)] text-white hover:bg-[var(--coral-deep)]"
                disabled={saving || busy}
                onClick={() => void persistAndClose({ requireCloud: true })}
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
              {post.angle ? (
                <p className="mt-1 text-sm text-[var(--ink-soft)]">{post.angle}</p>
              ) : null}
            </div>
            <CopyBtn text={formatFullNote(note, titleIndex)} label="复制整篇" />
          </div>
          {resultUrl ? (
            <div className="mt-4 overflow-hidden rounded-xl bg-white/70">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={resultUrl}
                alt="封面"
                className="mx-auto max-h-[480px] w-full object-contain"
              />
            </div>
          ) : null}
          <pre className="mt-4 whitespace-pre-wrap rounded-xl bg-white/70 p-4 text-sm leading-7 text-[var(--ink)]">
            {note.body || "这篇还没有保存正文。"}
          </pre>
          {note.tags.length ? (
            <div className="mt-3 flex flex-wrap gap-2">
              {note.tags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-md bg-[var(--coral)]/10 px-2 py-1 text-xs text-[var(--coral-deep)]"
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
      <div className="studio-shell rounded-2xl p-5">
        <div className="mb-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="font-display text-base text-[var(--ink)]">标题备选</h4>
            <div className="flex shrink-0 items-center gap-2">
              <Button type="button" size="sm" variant="outline" onClick={regenerateTitles}>
                <RefreshCw className="size-3.5" />
                重新生成标题
              </Button>
              <CopyBtn text={formatFullNote(note, titleIndex)} label="复制整篇" />
            </div>
          </div>
          <p className="mt-0.5 text-xs text-[var(--ink-soft)]">
            点左侧圆点选用标题（会按该标题重写正文）；点文字只改字，不会换选中。最多 20 个字。
          </p>
        </div>
        <ul className="space-y-2">
          {note.titles.map((t, i) => (
            <li key={i}>
              <div
                className={`flex items-center gap-1 rounded-xl border py-1 pr-2 ${
                  titleIndex === i
                    ? "border-[var(--coral)] bg-[var(--coral)]/8"
                    : "border-transparent bg-white/60"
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
                      ? "text-[var(--coral)]"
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

      <div ref={bodyRef} className="studio-shell rounded-2xl p-5">
        <div className="studio-shell rounded-2xl p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs text-[var(--coral)]">
              第{post.week}周 · {phaseLabel(post.phase, state.persona)} ·{" "}
              {pillarLabel(post.pillar)}
            </p>
            <h3 className="font-display mt-1 text-lg text-[var(--ink)]">
              {selectedTitle || post.titleHint}
            </h3>
            <p className="mt-1 text-sm text-[var(--ink-soft)]">{post.angle}</p>
          </div>
        </div>

        {post.materials.length ? (
          <ul className="mt-3 space-y-1 text-xs text-[var(--ink-soft)]">
            {post.materials.map((m) => (
              <li key={m.id}>素材：{m.polished}</li>
            ))}
          </ul>
        ) : null}

        <div className="mt-4 space-y-2">
          <Label htmlFor="extra">补充当下情况（可选）</Label>
          <Textarea
            id="extra"
            value={draftExtra}
            onChange={(e) => {
              draftExtraRef.current = e.target.value;
              setDraftExtra(e.target.value);
              schedulePersistDraft();
            }}
            onBlur={() => persistDraft()}
            onFocus={(e) => keepEditableInView(e.currentTarget)}
            className="field-sizing-fixed min-h-32 max-h-48 overflow-y-auto overscroll-contain bg-white/80 touch-manipulation"
            placeholder="越具体越好：离职第几天、投递/已读不回、猎头、正在做的项目名和进展。写完后点下方按钮，会写进正文。"
          />
          <p className="text-xs text-[var(--ink-soft)]">
            {bodyTouchedRef.current || post.draft?.userEdited
              ? "你已经改过正文，可以直接标为已发布。若要再补一句新情况，写在上面再点按钮，原文会保留。"
              : "填写不会自动生效，需点击「生成正文」才会进入文案。事实写得越全，正文越像你自己写的。"}
          </p>
        </div>

        <Button
          type="button"
          className="mt-4 h-11 gap-2 bg-[var(--coral)] px-6 text-white hover:bg-[var(--coral-deep)]"
          disabled={bodyBusy}
          onClick={runGenerateCopy}
        >
          <Sparkles className="size-4" />
          {bodyBusy
            ? "生成中…"
            : (bodyTouchedRef.current || post.draft?.userEdited) &&
                draftExtra.trim() &&
                draftExtra.trim() !== appliedExtraRef.current.trim()
              ? "把补充写进正文"
              : justGenerated
                ? "重新生成正文"
                : "生成正文"}
        </Button>
      </div>

      <div className="mb-3 flex items-center justify-between">
          <h4 className="font-display text-base text-[var(--ink)]">
            正文
          </h4>
          <CopyBtn text={note.body} />
        </div>
        {bodyHint ? (
          <p className="mb-2 text-xs text-[var(--coral)]">{bodyHint}</p>
        ) : justGenerated ? (
          <p className="mb-2 text-xs text-[var(--coral)]">
            已按当前标题重写正文（含你的补充）
          </p>
        ) : (
          <p className="mb-2 text-xs text-[var(--ink-soft)]">
            可直接改字，输入后会自动保存。
          </p>
        )}
        {bodyBusy && !note.body ? (
          <div className="rounded-xl bg-white/70 p-4 text-sm leading-7 text-[var(--ink-soft)]">
            模型正在写正文，稍等几秒…
          </div>
        ) : (
          <Textarea
            id="note-body"
            value={note.body}
            onChange={(e) => updateBody(e.target.value)}
            onBlur={() => persistDraft()}
            onFocus={(e) => keepEditableInView(e.currentTarget)}
            disabled={bodyBusy}
            enterKeyHint="enter"
            className="field-sizing-fixed min-h-72 max-h-[min(28rem,64svh)] scroll-mt-24 overflow-y-auto overscroll-contain bg-white/80 p-4 text-base leading-7 touch-manipulation md:min-h-96 md:max-h-[36rem]"
            placeholder="正文会出现在这里，也可以自己改。"
          />
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {note.tags.map((tag) => (
            <span
              key={tag}
              className="rounded-md bg-[var(--coral)]/10 px-2 py-1 text-xs text-[var(--coral-deep)]"
            >
              {tag}
            </span>
          ))}
          <CopyBtn text={note.tags.join(" ")} label="复制标签" />
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
          <p className="mr-auto text-xs text-[var(--ink-soft)]">
            {bodyTouchedRef.current || post.draft?.userEdited
              ? "改过的正文会按现在这篇发布。"
              : "确认后按当前标题和正文发布。"}
          </p>
          <Button
            type="button"
            className="h-11 bg-[var(--coral)] px-6 text-white hover:bg-[var(--coral-deep)]"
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
          <h4 className="font-display text-base text-[var(--ink)]">封面生图</h4>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => {
                const next = (seed || Date.now() % 100000) + 1;
                void generateCover(next);
              }}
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

        <div className="space-y-2 rounded-xl border border-[var(--coral)]/25 bg-[var(--coral)]/5 p-4">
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
            className="field-sizing-fixed min-h-32 max-h-48 overflow-y-auto overscroll-contain bg-white touch-manipulation"
            placeholder={coverPromptPlaceholderForPersona(state.persona)}
          />
          <p className="text-xs text-[var(--ink-soft)]">
            {seriesKind === "diary"
              ? "求职日记封面固定为同一版式：淡紫底、引号、绿色数字。这里按行写的数字会盖过正文，例如「沟通：1681」「已面：20（挂9过9未知2）」。小字写成「小字改成：38岁产品经理求职日记」。"
              : seriesKind === "restart"
                ? "重启笔记每次都按你那张 GPT 原图来画：同一人物、姿势、配色和版式。这里只写这一篇要换的一个小物件，不要改成实拍。"
                : firstSeriesCoverPost(post, state.posts)
                  ? "这篇在合集里。会按本系列第一张封面来画，保持人物和版式，不用上一张生成结果接着改。"
                  : post.collectionId
                    ? "这篇在合集里，系列还没有封面。这一张按标题、正文和提示词来画，之后同系列会沿用它。"
                    : "按标题、正文和这里的提示词出图。这里用来改风格或补充画面。只有写明「不要按正文/标题」时，才只按这段出图。"}
          </p>
        </div>

        <Button
          type="button"
          className="mt-4 h-11 w-full bg-[var(--coral)] text-white hover:bg-[var(--coral-deep)] sm:w-auto sm:px-8"
          disabled={busy}
          onClick={() => void generateCover()}
        >
          {busy ? "生成中…" : "生成封面"}
        </Button>
        {genError ? (
          <p className="mt-2 text-sm text-[var(--coral)]" role="alert">
            {genError}
          </p>
        ) : null}

        <div className="mt-4 overflow-hidden rounded-xl bg-white/70">
          {busy ? (
            <div className="px-4 py-16 text-center text-sm text-[var(--ink-soft)]">
              正在生成，请稍候…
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
            <div className="flex flex-col items-center gap-3 px-4 py-12 text-center text-sm text-[var(--ink-soft)]">
              <ImageIcon className="size-8 opacity-50" />
              <p>点「生成封面」即可出图</p>
            </div>
          )}
        </div>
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
          if (coverBlobRef.current) void rememberCover(post.id, resultUrl ?? "");
          setConfirmPublish(false);
        }}
        onCancel={() => setConfirmPublish(false)}
      />
        </>
      )}
    </div>
  );
}
