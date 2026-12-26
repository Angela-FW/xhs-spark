"use client";

import {
  useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref,
} from "react";
import { createPortal } from "react-dom";
import {
  ArrowUp, History, ImageIcon, ImagePlus, LoaderCircle, PenLine,
  Sparkles, Type, Undo2, X,
} from "lucide-react";
import { useAuth } from "./auth-provider";
import { AssistantSpotArt } from "./sketchbook-art";
import { Button } from "./ui/button";
import { aiFetch } from "@/lib/ai-fetch";
import { withAuthHeaders } from "@/lib/auth-fetch";
import { earlierNotesInCollection } from "@/lib/collection-series";
import { compressImageFile } from "@/lib/cover-image";
import { readCoverBlob } from "@/lib/cover-persist";
import { violatingContentReason } from "@/lib/content-safety";
import { coverFromUploadedImage, coverMethod, renderEditorCover } from "@/lib/editor-cover";
import {
  editorHistory, explicitTarget, HISTORY_LIMIT, inferTarget, isSavedNoteRequest,
  lookupSavedNoteAnswer, replaceRange, savedNotesForPrompt, shouldAdoptUploadedCover, targets,
  wantsNoteIcons, type EditTarget, type EditValue, type Revision, type TextRange,
} from "@/lib/editor-assistant";
import { alignDiaryTitleDay } from "@/lib/note-gen";
import { diaryDayInText } from "@/lib/persona-planners";
import { userPersonaPrompt } from "@/lib/persona-brief";
import type { AppState } from "@/lib/store";
import type { CalendarPost, PostDraft } from "@/lib/year-calendar";

type Preview = {
  base: string;
  label: string;
  value: EditValue;
  range?: TextRange | null;
  replacement?: string;
  restore?: boolean;
};

type Turn = { request: string; answer: string; lookup?: boolean };
type RefMode = "use" | "keep" | "style";
type Upload = { blob: Blob; url: string; mode: RefMode };
type CoverRequest = {
  base: string; instruction: string; prompt: string; reference?: Blob; referenceMode?: "keep" | "style";
};
const UPLOAD_LABEL = "参考上传的图片生成封面";
const USE_COVER_LABEL = "用上传的图片作为封面";
const IMAGE_TYPE = /^image\/(jpeg|png|webp)$/;
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

function imageFromClipboard(data: DataTransfer | null): File | undefined {
  if (!data) return undefined;
  const direct = Array.from(data.files).find((file) => file.type.startsWith("image/"));
  if (direct) return direct;
  const item = Array.from(data.items).find((i) => i.kind === "file" && i.type.startsWith("image/"));
  return item?.getAsFile() ?? undefined;
}
export type AssistantHandle = {
  select: (range: TextRange | null) => void;
  suggest: (
    kind: EditTarget, instruction: string,
    generate?: () => Promise<EditValue>, fallback?: () => Promise<EditValue>,
  ) => void;
};

type Props = {
  ref: Ref<AssistantHandle>;
  post: CalendarPost;
  state: AppState;
  draft: PostDraft;
  coverUrl: string | null;
  coverReady: boolean;
  canGenerate: boolean;
  configure: () => void;
  disabled: boolean;
  onApply: (value: EditValue) => Promise<PostDraft>;
};

function CoverPreview({ image }: { image: Blob }) {
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const url = URL.createObjectURL(image);
    if (ref.current) ref.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [image]);
  // eslint-disable-next-line @next/next/no-img-element
  return <img ref={ref} alt="候选封面" className="mx-auto max-h-72 rounded-xl border border-[var(--line)] object-contain" />;
}

function fieldKey(draft: PostDraft, kind: EditTarget) {
  if (kind === "body") return draft.body;
  if (kind === "titles") return JSON.stringify([draft.titles, draft.titleIndex]);
  if (kind === "tags") return JSON.stringify(draft.tags);
  return JSON.stringify([draft.coverUpdatedAt, draft.coverPrompt?.trim() ?? "", !!draft.hasCover]);
}

export function EditorAssistant({
  ref, post, state, draft, coverUrl, coverReady, canGenerate, configure, disabled, onApply,
}: Props) {
  const { user } = useAuth();
  const key = JSON.stringify([user?.id ?? null, state.activeWorkspaceId, post.id]);
  const title = draft.titles[draft.titleIndex] || post.titleHint;
  const base = JSON.stringify([key, draft.body, draft.titles, draft.titleIndex, draft.tags, draft.extra?.trim(),
    draft.coverPrompt?.trim(), draft.coverUpdatedAt, coverUrl, post.status]);
  const [mobile, setMobile] = useState(false);
  const [input, setInput] = useState("");
  const [target, setTarget] = useState<EditTarget | null>(null);
  const [lastTarget, setLastTarget] = useState<EditTarget>("body");
  const [selection, setSelection] = useState<(TextRange & { source: string }) | null>(null);
  const range = selection?.source === draft.body ? selection : null;
  const [turns, setTurns] = useState<Turn[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [confirmation, setConfirmation] = useState<CoverRequest | null>(null);
  const [upload, setUpload] = useState<Upload | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const uploadUrl = upload?.url;
  useEffect(() => () => {
    if (uploadUrl) URL.revokeObjectURL(uploadUrl);
  }, [uploadUrl]);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [versions, setVersions] = useState<Revision[] | null>(null);
  const [undo, setUndo] = useState<{ previous: EditValue; after: string } | null>(null);
  const request = useRef<AbortController | null>(null);
  const current = useRef(base);
  const dialog = useRef<HTMLDialogElement>(null);
  const messages = useRef<HTMLDivElement>(null);
  const latestTurn = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const busy = !!pending || disabled;
  const stale = !!preview && preview.base !== base;
  const canUndo = undo && undo.after === fieldKey(draft, undo.previous.kind);
  const inferred: EditTarget = upload ? "cover" : range ? "body"
    : target ?? explicitTarget(input) ?? preview?.value.kind ?? inferTarget(input, lastTarget);

  useLayoutEffect(() => {
    current.current = base;
    return () => { current.current = ""; };
  }, [base]);

  useEffect(() => {
    const media = matchMedia("(max-width: 1023px)");
    const update = () => setMobile(media.matches);
    update();
    media.addEventListener("change", update);
    return () => {
      media.removeEventListener("change", update);
      request.current?.abort();
    };
  }, []);

  useEffect(() => {
    const el = messages.current;
    if (!el) return;
    if (versions) {
      el.scrollTop = 0;
      return;
    }
    if (turns[turns.length - 1]?.lookup && latestTurn.current) {
      latestTurn.current.scrollIntoView({ block: "start" });
      return;
    }
    el.scrollTop = el.scrollHeight;
  }, [turns, pending, error, versions, confirmation, preview?.label]);

  function reveal() {
    if (mobile && !dialog.current?.open) dialog.current?.showModal();
    else panel.current?.scrollIntoView({ block: "nearest" });
  }

  useImperativeHandle(ref, () => ({
    select(next) {
      if (preview || pending || confirmation) return;
      if (!next && !selection) return;
      setSelection(next && { ...next, source: draft.body });
      if (next) {
        setTarget(null);
        setVersions(null);
      }
    },
    suggest(kind, instruction, generate, fallback) {
      reveal();
      if (preview || confirmation || busy) {
        setError("请先处理当前建议，再开始下一次生成。");
        return;
      }
      setVersions(null);
      setSelection(null);
      void send(kind, instruction, generate, true, fallback);
    },
  }));

  function addTurn(userText: string, answer: string, lookup = false) {
    setTurns((prev) => [...prev.slice(-19), { request: userText, answer, lookup }]);
  }

  async function addImage(file: File | undefined) {
    if (!file) return;
    if (!IMAGE_TYPE.test(file.type)) {
      setError("只支持 jpg、png、webp 图片。");
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setError("图片超过 15MB，请换一张小一点的。");
      return;
    }
    if (busy || confirmation || (preview && preview.value.kind !== "cover")) {
      setError("请先处理当前建议，再上传图片。");
      return;
    }
    try {
      const kept = await compressImageFile(file, 1440, 0.92);
      setUpload((prev) => ({ blob: kept, url: URL.createObjectURL(kept), mode: prev?.mode ?? "use" }));
      setError("");
      setTarget("cover");
      setSelection(null);
      composer.current?.focus();
    } catch {
      setError("这张图片读取失败，请换一张。");
    }
  }

  function checkBase(expected: string) {
    if (!expected || current.current !== expected) {
      throw new Error("原稿已变动，为避免覆盖，请基于最新内容重新生成。");
    }
  }

  async function run(status: string, work: (signal: AbortSignal) => Promise<void>) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(status);
    setError("");
    try {
      await work(controller.signal);
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(err instanceof Error ? err.message : "操作失败，请重试。");
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        setPending("");
      }
    }
  }

  async function generateImage(job: CoverRequest, signal: AbortSignal) {
    checkBase(job.base);
    signal.throwIfAborted();
    checkBase(job.base);
    const image = await renderEditorCover({
      post, state, title, body: draft.body, extra: draft.extra ?? "",
      prompt: job.prompt, reference: job.reference, referenceMode: job.referenceMode, signal,
    });
    signal.throwIfAborted();
    checkBase(job.base);
    setPreview({ base, label: job.instruction, value: { kind: "cover", image, prompt: job.prompt } });
    setConfirmation(null);
    setUpload(null);
    addTurn(job.instruction, "封面已生成，采用后才会替换。");
    setInput("");
    setTarget(null);
  }

  async function adoptUploadedCover(blob: Blob, instruction: string, expected: string, signal: AbortSignal) {
    checkBase(expected);
    signal.throwIfAborted();
    const image = await coverFromUploadedImage(blob, signal);
    signal.throwIfAborted();
    checkBase(expected);
    setPreview({ base, label: instruction, value: { kind: "cover", image, prompt: draft.coverPrompt ?? "" } });
    setConfirmation(null);
    setUpload(null);
    addTurn(instruction, "已用你上传的图片作为封面，采用后才会替换。");
    setInput("");
    setTarget(null);
  }

  async function send(
    kind: EditTarget, instruction: string, generate?: () => Promise<EditValue>,
    manual = false, fallback?: () => Promise<EditValue>,
  ) {
    if (!instruction || busy) return;
    const blocked = violatingContentReason(instruction);
    if (blocked) {
      setError(blocked);
      return;
    }
    if (!generate && isSavedNoteRequest(instruction)) {
      await run("正在查找已保存的笔记…", async () => {
        const answer = lookupSavedNoteAnswer(state.posts, post, instruction, {
          titles: draft.titles, titleIndex: draft.titleIndex, body: draft.body, tags: draft.tags,
        });
        addTurn(instruction, answer, true);
        setInput("");
        setTarget(null);
      });
      return;
    }
    if (kind === "cover" && !coverReady) {
      setError("原封面还未载入，请稍后再试。");
      return;
    }
    const coverAdopt = kind === "cover" && !!upload && shouldAdoptUploadedCover(instruction, upload.mode);
    const pendingLabel = coverAdopt
      ? "正在放入封面…"
      : wantsNoteIcons(instruction)
        ? "正在往正文里加图标…"
        : `正在按要求改${targets[kind]}…`;
    await run(pendingLabel, async (signal) => {
      if (stale) checkBase(preview!.base);
      const prior = preview?.value.kind === kind ? preview : null;
      const selected = manual ? null : prior?.range ?? range;
      if (kind === "cover") {
        const last = prior?.value.kind === "cover" ? prior.value : null;
        const previous = last?.prompt ?? draft.coverPrompt;
        const uploaded = manual ? null : upload;
        if (uploaded && shouldAdoptUploadedCover(instruction, uploaded.mode)) {
          await adoptUploadedCover(uploaded.blob, instruction, base, signal);
          return;
        }
        const typed = instruction === UPLOAD_LABEL || instruction === USE_COVER_LABEL ? "" : instruction;
        const prompt = manual ? draft.coverPrompt ?? "" : uploaded ? typed :
          [previous, instruction].filter(Boolean).join("\n").slice(-1600);
        const method = coverMethod(post, state, title, prompt);
        const remote = !!uploaded || (method !== "diary" && method !== "typography");
        const reference = uploaded ? uploaded.blob
          : remote && !manual && !/重新画|从头|全新|不要参考/.test(instruction)
            ? last?.image ?? (coverUrl ? await readCoverBlob(coverUrl) : undefined) : undefined;
        const job: CoverRequest = {
          base, instruction, prompt, reference,
          referenceMode: uploaded?.mode === "style" ? "style" : uploaded ? "keep" : undefined,
        };
        if (remote) {
          setConfirmation(job);
          return;
        }
        await generateImage(job, signal);
        return;
      }
      let value: EditValue;
      let replacement: string | undefined;
      if (generate) {
        value = await generate();
      } else {
        signal.throwIfAborted();
        const series = earlierNotesInCollection(post, state.posts, state.collections);
        const savedNotes = savedNotesForPrompt(state.posts, post, instruction, {
          titles: draft.titles, titleIndex: draft.titleIndex, body: draft.body, tags: draft.tags,
        });
        const wantsSeries = /接着|续写|合集|上一篇|前文|参考/.test(instruction);
        const context = [
          userPersonaPrompt(state.persona).slice(0, 1200), post.angle,
          draft.extra, wantsSeries && series && JSON.stringify(series),
        ].filter(Boolean).join("\n");
        const candidate = prior?.value.kind === "titles"
          ? prior.value.titles.join("\n")
          : prior?.value.kind === "tags"
            ? prior.value.tags.join(" ")
            : prior?.replacement;
        const collectionName = post.collectionId
          ? state.collections.find((c) => c.id === post.collectionId)?.name
          : series?.name;
        try {
          const res = await aiFetch("/api/editor-assist", {
            method: "POST", signal,
            headers: await withAuthHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify({
              kind, title, titleHint: post.titleHint, titles: draft.titles, tags: draft.tags,
              persona: state.persona, format: post.format, angle: post.angle, collectionName,
              context, instruction, candidate, body: draft.body, savedNotes,
              selection: selected && draft.body.slice(selected.start, selected.end),
              dialogue: turns.slice(-6).map((t) => `用户：${t.request}\n助手：${
                t.lookup
                  ? "已找出并展示用户要看的已保存笔记原文。"
                  : t.answer.length > 40
                    ? "已给出一版修改建议，等用户确认。"
                    : t.answer
              }`).join("\n"),
            }),
          });
          const data = await res.json().catch(() => null);
          if (!res.ok || !data) throw new Error(data?.error || "助手暂时不可用，请重试。");
          if (kind === "titles") {
            if (!data.titles?.length) throw new Error("没有生成可用的标题。");
            const day = diaryDayInText(post.titleHint);
            value = {
              kind,
              titles: data.titles.map((item: string) => alignDiaryTitleDay(item, day)),
              titleIndex: 0,
            };
          } else if (kind === "tags") {
            if (!data.tags?.length) throw new Error("没有生成可用的标签。");
            value = { kind, tags: data.tags };
          } else {
            if (!data.text?.trim()) throw new Error("没有生成可用的正文。");
            replacement = String(data.text);
            value = { kind, body: replaceRange(draft.body, selected, replacement), userEdited: true };
          }
        } catch (err) {
          if (!fallback || signal.aborted) throw err;
          value = await fallback();
        }
      }
      signal.throwIfAborted();
      checkBase(base);
      const answer = value.kind === "titles" ? value.titles.join("\n") :
        value.kind === "tags" ? value.tags.join(" ") :
        value.kind === "body" ? replacement ?? value.body : "";
      setPreview({ base, label: instruction, value, range: selected, replacement: answer });
      addTurn(instruction, answer);
      setInput("");
      setTarget(null);
    });
  }

  async function commit(value: EditValue, label: string, expected: string) {
    await run("正在备份并保存…", async () => {
      checkBase(expected);
      if (value.kind === "cover" && !coverReady) throw new Error("请等待原封面载入。");
      const previous: EditValue = value.kind === "body"
        ? { kind: "body", body: draft.body, userEdited: !!draft.userEdited, tags: draft.tags }
        : value.kind === "titles"
          ? { kind: "titles", titles: draft.titles, titleIndex: draft.titleIndex }
          : value.kind === "tags"
            ? { kind: "tags", tags: draft.tags }
            : { kind: "cover", image: coverUrl ? await readCoverBlob(coverUrl) : null, prompt: draft.coverPrompt ?? "" };
      checkBase(expected);
      try {
        await editorHistory(key, { time: Date.now(), label, value: previous });
      } catch {
        throw new Error("无法保存历史版本，已停止修改。请检查浏览器存储空间。");
      }
      checkBase(expected);
      const saved = await onApply(value);
      setUndo({ previous, after: fieldKey(saved, value.kind) });
      setLastTarget(value.kind);
      setPreview(null);
      setSelection(null);
      setVersions(null);
      setTarget(null);
      addTurn("", `已${label.startsWith("撤销") ? "撤销" : label.startsWith("恢复") ? "恢复" : "采用"}${targets[value.kind]}修改。`);
    });
  }

  function showHistory() {
    setError("");
    if (versions) return setVersions(null);
    void run("正在读取历史版本…", async () => {
      try {
        setVersions(await editorHistory(key));
      } catch {
        throw new Error("无法读取本机历史版本。");
      }
    });
  }

  const value = preview?.value;
  const primary = "h-9 rounded-full bg-[var(--coral)] px-4 text-white hover:bg-[var(--coral-deep)]";
  const secondary = "h-9 rounded-full border-[var(--ink)]/20 bg-white/70 px-4";
  const layout = (
    <div ref={panel} className={`paper-sheet flex h-full min-w-0 flex-col overflow-hidden rounded-t-2xl text-sm lg:rounded-2xl ${dragging ? "ring-2 ring-[var(--coral)]" : ""}`}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDragging(false);
        void addImage(Array.from(e.dataTransfer.files).find((file) => file.type.startsWith("image/")));
      }}>
      <div className="flex items-center gap-2 border-b border-[var(--line)] px-5 py-4">
        <h3 className="font-display mr-auto text-base text-[var(--ink)]">{versions ? "历史版本" : "AI 编辑助手"}</h3>
        {canUndo && !versions && !preview && !confirmation && (
          <Button size="sm" variant="outline" className="h-8 rounded-full border-[var(--ink)]/20 bg-white/70 px-3 text-xs" disabled={busy}
            onClick={() => void commit(undo.previous, "撤销上次修改", base)}><Undo2 className="size-3.5" />撤销</Button>
        )}
        <Button variant="outline" size="sm" className="h-8 rounded-full border-[var(--ink)]/20 bg-white/70 px-3 text-xs" disabled={busy || !!confirmation || !!preview} onClick={showHistory}>
          <History className="size-3.5" />{versions ? "返回对话" : "历史"}
        </Button>
        {mobile && <Button size="icon" variant="ghost" className="rounded-full" aria-label="收起助手" onClick={() => dialog.current?.close()}><X /></Button>}
      </div>
      <div ref={messages} className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-4 leading-6 [overflow-wrap:anywhere]">
        {versions ? (
          <>
            <p className="text-[var(--ink-soft)]">此浏览器保留最近 {HISTORY_LIMIT} 次采用或恢复前的版本。</p>
            {!versions.length && <p>这篇笔记还没有历史版本。</p>}
            {versions.map((version) => (
              <button key={version.time} className="block w-full border-b border-[var(--line)] pb-3 text-left hover:text-[var(--coral-deep)]"
                onClick={() => {
                  setPreview({ base, label: `恢复${targets[version.value.kind]}`, value: version.value, restore: true });
                  setVersions(null);
                }}>
                <span className="font-medium">{targets[version.value.kind]} · {new Date(version.time).toLocaleString("zh-CN")}</span>
                <span className="block truncate text-[var(--ink-soft)]">修改前 · {version.label}</span>
              </button>
            ))}
          </>
        ) : (
          <>
            {!turns.length && !preview && !confirmation && !pending && (
              <div className="pt-1">
                <AssistantSpotArt className="mx-auto mb-2 h-22 w-32" />
                <h4 className="font-display text-[1.2rem] leading-tight text-[var(--ink)]"><span className="ink-underline">这篇笔记，想怎么改？</span></h4>
                <p className="mb-3.5 mt-2 text-[var(--ink-soft)]">在正文里选中一段，就能只改那一段。所有建议都由你确认后采用。</p>
                <div className="space-y-2">
                  {([
                    [PenLine, "body", draft.body ? "保留事实，语气更像聊天" : "根据标题和素材写一篇正文"],
                    [Type, "titles", "给我五个更有吸引力的标题"],
                    [ImageIcon, "cover", "按这篇笔记生成封面"],
                  ] as const).map(([Icon, kind, text]) => (
                    <button key={kind} className="sketch-note flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-left text-[var(--ink)] transition-colors hover:border-[var(--coral)]/55 hover:text-[var(--coral-deep)]"
                      onClick={() => {
                        setInput(text);
                        setTarget(kind);
                        if (kind !== "body") setSelection(null);
                        composer.current?.focus();
                      }}><Icon className="size-4 shrink-0 text-[var(--coral)]" />{text}</button>
                  ))}
                </div>
              </div>
            )}
            {turns.map((turn, index) => (
              <div key={index} ref={index === turns.length - 1 ? latestTurn : undefined} className="space-y-2">
                {turn.request && <p className="ml-auto w-fit max-w-[90%] whitespace-pre-wrap rounded-2xl rounded-br-md border border-[var(--line)] bg-[var(--blush)]/55 px-3 py-2 text-[var(--ink)]">{turn.request}</p>}
                {!(preview && !preview.restore && index === turns.length - 1 && !turn.lookup) &&
                  (turn.lookup
                    ? <div className="space-y-2">
                        <p className="whitespace-pre-wrap">{turn.answer}</p>
                        {turn.answer.length > 40 && (
                          <button type="button" className="text-xs text-[var(--coral-deep)]"
                            onClick={() => void navigator.clipboard.writeText(turn.answer)}>复制原文</button>
                        )}
                      </div>
                    : turn.answer.length > 120
                    ? <details><summary className="cursor-pointer text-[var(--ink-soft)]">查看上次建议</summary><p className="whitespace-pre-wrap">{turn.answer}</p></details>
                    : <p className="whitespace-pre-wrap">{turn.answer}</p>)}
              </div>
            ))}
            {preview && value && !confirmation && (
              <div className="space-y-3">
                <p className="font-display text-base text-[var(--ink)]">{preview.restore ? "恢复预览" : preview.range ? "仅修改选中内容" : `${targets[value.kind]}建议`}</p>
                {value.kind === "cover" ? (
                  <div className="grid grid-cols-2 gap-2 text-xs text-[var(--ink-soft)]">
                    <div>当前封面
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {coverUrl ? <img alt="当前封面" src={coverUrl} className="rounded-xl border border-[var(--line)]" /> : <p>暂无</p>}
                    </div>
                    <div>修改后{value.image ? <CoverPreview image={value.image} /> : <p>无封面</p>}</div>
                  </div>
                ) : (
                  <>
                    <details open={!!preview.range} className="text-[var(--ink-soft)]">
                      <summary className="cursor-pointer">修改前</summary>
                      <p className="whitespace-pre-wrap">{value.kind === "titles" ? draft.titles.join("\n") :
                        value.kind === "tags" ? (draft.tags.join(" ") || "（无标签）") :
                        preview.range ? draft.body.slice(preview.range.start, preview.range.end) : draft.body || "（空白）"}</p>
                    </details>
                    <div className="border-l-2 border-[var(--coral)] pl-3 text-[var(--ink)]">
                      <p className="mb-1 text-xs font-medium text-[var(--coral-deep)]">修改后</p>
                      {value.kind === "titles" ? value.titles.map((t, i) => (
                        <label key={i} className="flex cursor-pointer gap-2 py-1">
                          <input type="radio" name="suggested-title" className="accent-[var(--coral)]" checked={value.titleIndex === i}
                            onChange={() => setPreview({ ...preview, value: { ...value, titleIndex: i } })} />{t}
                        </label>
                      )) : value.kind === "tags" ? (
                        <div className="flex flex-wrap gap-1.5 py-1">
                          {value.tags.map((tag) => (
                            <span key={tag} className="rounded-full border border-[var(--coral)]/20 bg-[var(--blush)]/55 px-2.5 py-0.5 text-xs text-[var(--coral-deep)]">{tag}</span>
                          ))}
                        </div>
                      ) : <p className="whitespace-pre-wrap">{preview.replacement ?? (value.body || "（空白）")}</p>}
                    </div>
                  </>
                )}
              </div>
            )}
            {confirmation && <p>{
              confirmation.referenceMode === "style" ? "将参考你上传图片的配色和氛围，按文字描述重新画一张。"
                : confirmation.referenceMode ? "将在你上传的图片基础上重新绘制，人物和构图尽量保留。"
                : confirmation.reference ? "将参考当前图片重新绘制，其他细节也可能变化。" : "将用硅基流动生成新封面。"
            }这会消耗你的生图额度。</p>}
          </>
        )}
        {pending && <p role="status" className="flex items-center gap-2"><LoaderCircle className="size-4 animate-spin" />{pending}</p>}
        {(error || stale) && <p role="alert" className="text-[var(--danger)]">{error || "原稿已变动，请放弃建议后重新生成。"}</p>}
      </div>
      {confirmation ? (
        <div className="flex justify-end gap-2 border-t border-[var(--line)] px-5 py-3">
          <Button variant="outline" className={secondary} disabled={busy} onClick={() => { setConfirmation(null); setError(""); }}>取消</Button>
          <Button className={primary} disabled={busy} onClick={() => {
            if (!canGenerate) {
              dialog.current?.close();
              configure();
              return;
            }
            void run("正在生成封面…", (signal) => generateImage(confirmation, signal));
          }}>{canGenerate ? "确认生图" : "配置生图 Key"}</Button>
        </div>
      ) : preview && (
        <div className="flex justify-end gap-2 border-t border-[var(--line)] px-5 py-3">
          <Button variant="outline" className={secondary} disabled={busy} onClick={() => {
            setPreview(null); setError(""); setSelection(null); addTurn("", "未采用，原稿未变。");
          }}>放弃</Button>
          <Button className={primary} disabled={busy || stale} onClick={() => void commit(preview.value, preview.label, preview.base)}>
            {preview.restore ? "确认恢复" : preview.range ? "替换选区" : `采用${targets[preview.value.kind]}`}
          </Button>
        </div>
      )}
      {!versions && !confirmation && !preview?.restore && (
        <form className="border-t border-[var(--line)] px-5 py-3" onSubmit={(e) => {
          e.preventDefault();
          void send(inferred, input.trim() || (upload ? (upload.mode === "use" ? USE_COVER_LABEL : UPLOAD_LABEL) : ""));
        }}>
          {range && <div className="mb-2 flex items-center gap-2 text-[var(--ink-soft)]">
            <span className="flex-1 truncate">选区：{draft.body.slice(range.start, range.end)}</span>
            {!preview && <Button size="icon-xs" variant="ghost" type="button" aria-label="取消选区" onClick={() => setSelection(null)}><X /></Button>}
          </div>}
          <div className="rounded-2xl border border-[var(--line)] bg-[#fffdfb] p-2 focus-within:border-[var(--coral)]">
            {upload && (
              <div className="mb-1 flex items-center gap-3 px-1 pt-1">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={upload.url} alt="参考图" className="h-16 w-12 shrink-0 rounded-lg border border-[var(--line)] object-cover" />
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                  {([["use", "直接使用"], ["keep", "保持原图"], ["style", "参考风格"]] as const).map(([mode, label]) => (
                    <button key={mode} type="button" className="dialog-tab pb-0.5" aria-pressed={upload.mode === mode}
                      disabled={busy} onClick={() => setUpload({ ...upload, mode })}>{label}</button>
                  ))}
                  <span className="w-full text-[var(--ink-soft)]">
                    {upload.mode === "use" ? "原图直接当封面，不重新生成"
                      : upload.mode === "keep" ? "人物和构图尽量不变，只按你的话调整"
                        : "借用配色和氛围，画面按文字重新画"}
                  </span>
                </div>
                <Button size="icon-xs" variant="ghost" type="button" aria-label="移除参考图" disabled={busy}
                  onClick={() => setUpload(null)}><X /></Button>
              </div>
            )}
            <textarea ref={composer} rows={2} aria-label="给助手的要求" value={input} maxLength={1500} disabled={!!pending}
              className="w-full resize-none px-1 py-1 leading-6 outline-none"
              placeholder={upload ? (upload.mode === "use" ? "直接用这张当封面。也可以写「用这个封面」" : "想怎么画？可以留空（也可以直接粘贴图片）") : preview ? "继续调整这版建议…" : range ? "想怎么改这段？" : "告诉我想写什么，或怎么改…可粘贴图片作参考"}
              onChange={(e) => setInput(e.target.value)}
              onPaste={(e) => {
                const file = imageFromClipboard(e.clipboardData);
                if (!file) return;
                e.preventDefault();
                void addImage(file);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !mobile && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                }
              }} />
            <div className="flex items-center gap-4 px-1">
              {(["body", "titles", "tags", "cover"] as const).map((k) => (
                <button key={k} type="button" className="dialog-tab pb-1.5 disabled:opacity-45"
                  aria-pressed={inferred === k} disabled={busy || !!preview || (!!range && k !== "body") || (!!upload && k !== "cover")}
                  onClick={() => setTarget(target === k ? null : k)}>{targets[k]}</button>
              ))}
              <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  void addImage(file);
                }} />
              <Button type="button" variant="ghost" size="icon-sm" className="ml-auto rounded-full" aria-label="上传封面或参考图"
                title="上传封面或参考图（也可直接粘贴或拖入）" disabled={busy || !!pending}
                onClick={() => fileInput.current?.click()}><ImagePlus /></Button>
              <Button type="submit" className="rounded-full bg-[var(--coral)] text-white hover:bg-[var(--coral-deep)]" size="icon" aria-label="发送"
                disabled={(!input.trim() && !upload) || busy || stale}><ArrowUp /></Button>
            </div>
          </div>
        </form>
      )}
    </div>
  );

  return mobile ? createPortal(
    <>
      <Button className="fixed right-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-30 h-11 rounded-full border border-white/60 bg-[var(--coral)] px-4 text-white shadow-[0_3px_0_rgba(52,82,58,0.4),0_12px_28px_-14px_rgba(90,52,40,0.6)] hover:bg-[var(--coral-deep)]"
        onClick={reveal}><Sparkles />{range ? "改选区" : "AI 助手"}</Button>
      <dialog ref={dialog} aria-label="AI 编辑助手"
        className="fixed inset-x-0 top-auto bottom-0 m-0 h-[82dvh] max-h-[95dvh] w-full max-w-none bg-transparent pb-[env(safe-area-inset-bottom)] backdrop:bg-[color-mix(in_oklab,var(--ink)_38%,transparent)]"
        onClick={(e) => { if (e.target === e.currentTarget) dialog.current?.close(); }}>
        {layout}
      </dialog>
    </>, document.body,
  ) : <aside className="sticky top-[4.875rem] hidden h-[calc(100dvh-12rem)] min-h-[26rem] lg:block">{layout}</aside>;
}
