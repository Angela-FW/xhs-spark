"use client";

import { useEffect, useRef, useState } from "react";
import { Trash2, Undo2 } from "lucide-react";
import { useAppStore } from "@/components/app-store";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { InsightSpotArt } from "@/components/sketchbook-art";
import { polishInsightCards } from "@/lib/insight-ai";
import { processInsights, recommendPostsForInsight } from "@/lib/insights";
import { insightPlaceholderForPersona, pillarLabel } from "@/lib/persona";
import {
  DesktopVoiceControl,
  MobileVoiceBar,
  useVoiceDictation,
} from "@/components/voice-input-button";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";

function insightSubmittedAt(createdAt: string | undefined, id: string): string {
  const direct = createdAt ? new Date(createdAt) : null;
  const fromId = /^ins-(\d{10,})-/.exec(id);
  const date =
    direct && !Number.isNaN(direct.getTime())
      ? direct
      : fromId
        ? new Date(Number(fromId[1]))
        : null;
  if (!date || Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function InsightInbox() {
  const { state, addInsights, deleteInsight, assignInsight } = useAppStore();
  const [raw, setRaw] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [undoRaw, setUndoRaw] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const rawRef = useRef(raw);
  const undoTimerRef = useRef(0);
  const sessionAnchorRef = useRef<{
    prefix: string;
    suffix: string;
    undoBefore: string;
  } | null>(null);

  useEffect(() => {
    rawRef.current = raw;
  }, [raw]);

  useEffect(() => () => window.clearTimeout(undoTimerRef.current), []);

  const voice = useVoiceDictation({
    disabled: busy,
    onError: setError,
    onSessionStart: () => {
      setError(null);
      window.clearTimeout(undoTimerRef.current);
      setUndoRaw(null);
      const cur = rawRef.current;
      const el = textareaRef.current;
      if (el && document.activeElement === el) {
        const start = el.selectionStart ?? cur.length;
        const end = el.selectionEnd ?? start;
        sessionAnchorRef.current = {
          prefix: cur.slice(0, start),
          suffix: cur.slice(end),
          undoBefore: cur,
        };
      } else {
        sessionAnchorRef.current = {
          prefix: cur.trim() ? `${cur.replace(/\s+$/, "")}\n` : "",
          suffix: "",
          undoBefore: cur,
        };
      }
    },
    onSessionUpdate: (text, isFinal) => {
      const anchor = sessionAnchorRef.current ?? {
        prefix: rawRef.current.trim() ? `${rawRef.current.replace(/\s+$/, "")}\n` : "",
        suffix: "",
        undoBefore: rawRef.current,
      };
      sessionAnchorRef.current = anchor;
      const next = text ? `${anchor.prefix}${text}${anchor.suffix}` : `${anchor.prefix}${anchor.suffix}`;
      rawRef.current = next;
      setRaw(next);
      const el = textareaRef.current;
      if (el && !anchor.suffix) {
        window.requestAnimationFrame(() => {
          el.scrollTop = el.scrollHeight;
        });
      }
      if (isFinal) {
        sessionAnchorRef.current = null;
        if (text.trim()) {
          setUndoRaw(anchor.undoBefore);
          window.clearTimeout(undoTimerRef.current);
          undoTimerRef.current = window.setTimeout(() => setUndoRaw(null), 8000);
          if (el) {
            const caret = anchor.prefix.length + text.length;
            window.requestAnimationFrame(() => {
              el.setSelectionRange(caret, caret);
            });
          }
        }
      }
    },
    onSessionCancel: () => {
      const anchor = sessionAnchorRef.current;
      sessionAnchorRef.current = null;
      if (anchor) {
        rawRef.current = anchor.undoBefore;
        setRaw(anchor.undoBefore);
      }
    },
  });
  const voiceActive = voice.phase !== "idle";

  const insights = state.insights.filter(
    (insight) => !(state.deletedInsightIds ?? []).includes(insight.id),
  );

  async function onProcess() {
    if (!raw.trim()) {
      setError("先粘贴一段近期感悟");
      return;
    }
    setError(null);
    window.clearTimeout(undoTimerRef.current);
    setUndoRaw(null);
    const cards = processInsights(raw, state.persona);
    if (!cards.length) {
      setError("没有识别到可用片段，试着多写几句或分段");
      return;
    }
    setBusy(true);
    try {
      const polished = await polishInsightCards(cards, state.persona);
      addInsights(polished);
      setRaw("");
    } catch {
      addInsights(cards);
      setRaw("");
      setError("模型润色失败，已先用本地整理入库");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="studio-shell rounded-2xl p-5">
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h3 className="font-display text-lg text-[var(--ink)]">
              <span className="ink-underline">灵感收集箱</span>
            </h3>
            <p className="mt-1 text-sm text-[var(--ink-soft)]">
              不定期粘贴零散想法，也可以直接用语音说。我会帮你润色措辞，并优先推荐到还没发布、更靠前的笔记。
            </p>
          </div>
          {insights.length > 0 ? (
            <InsightSpotArt className="hidden h-18 w-24 shrink-0 sm:block" />
          ) : null}
        </div>
        <div className="mt-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <Label htmlFor="insight-raw">近期感悟</Label>
              {voice.phase === "recording" ? (
                <span className="text-xs text-[var(--coral)]">正在听，边说边出字…</span>
              ) : voice.phase === "sending" ? (
                <span className="text-xs text-[var(--ink-soft)]">正在校准标点…</span>
              ) : undoRaw !== null ? (
                <button
                  type="button"
                  onClick={() => {
                    window.clearTimeout(undoTimerRef.current);
                    rawRef.current = undoRaw;
                    setRaw(undoRaw);
                    setUndoRaw(null);
                  }}
                  className="inline-flex items-center gap-1 text-xs text-[var(--ink-soft)] underline decoration-[var(--line)] underline-offset-4 transition-colors hover:text-[var(--coral-deep)]"
                >
                  <Undo2 className="size-3" />
                  撤销刚才语音
                </button>
              ) : null}
            </div>
            <DesktopVoiceControl voice={voice} />
          </div>
          <Textarea
            ref={textareaRef}
            id="insight-raw"
            value={raw}
            readOnly={voiceActive}
            onChange={(e) => {
              if (undoRaw !== null) {
                window.clearTimeout(undoTimerRef.current);
                setUndoRaw(null);
              }
              setRaw(e.target.value);
            }}
            placeholder={
              voice.phase === "recording"
                ? "正在听你说，文字会实时出现在这里…"
                : insightPlaceholderForPersona(state.persona)
            }
            className={`min-h-32 rounded-2xl bg-[#fffdfb] transition-colors ${
              voice.phase === "recording"
                ? "border-[var(--coral)]/65 ring-2 ring-[var(--coral)]/15"
                : "border-[var(--line)]"
            }`}
            disabled={busy}
          />
          <MobileVoiceBar voice={voice} />
        </div>
        {error ? (
          <p className="mt-2 text-sm text-[var(--danger)]" role="alert">
            {error}
          </p>
        ) : null}
        <div className="mt-4 flex justify-end">
          <Button
            type="button"
            className="h-10 rounded-full bg-[var(--coral)] px-5 text-white hover:bg-[var(--coral-deep)]"
            disabled={busy || voiceActive}
            onClick={() => void onProcess()}
          >
            {busy ? "正在润色…" : voice.phase === "sending" ? "正在校准语音…" : "整理并入库"}
          </Button>
        </div>
      </div>

      {!insights.length ? (
        <div className="studio-shell rounded-2xl px-6 py-9 text-center text-sm text-[var(--ink-soft)]">
          <InsightSpotArt className="mx-auto mb-2 h-20 w-28" />
          <p>还没有感悟。贴一段真实想法过来即可。</p>
        </div>
      ) : (
        <ul className="divide-y divide-[var(--line)] border-y border-[var(--line)]">
          {insights.map((insight) => {
            const recs = recommendPostsForInsight(insight, state.posts);
            const submittedAt = insightSubmittedAt(insight.createdAt, insight.id);
            return (
              <li key={insight.id} className="py-5">
                <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--coral)]">
                  <span>{pillarLabel(insight.pillar)}</span>
                  {submittedAt ? (
                    <span className="text-[var(--ink-soft)]">提交于 {submittedAt}</span>
                  ) : null}
                  {insight.desensitizeNote ? (
                    <span className="text-amber-700">{insight.desensitizeNote}</span>
                  ) : null}
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="ml-auto text-[var(--ink-soft)] hover:text-[var(--coral)]"
                    onClick={() => setPendingDeleteId(insight.id)}
                  >
                    <Trash2 className="size-3.5" />
                    删除
                  </Button>
                </div>
                <p className="mt-2 text-sm text-[var(--ink-soft)]">原话：{insight.raw}</p>
                <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-[var(--ink)]">
                  润色：{insight.polished}
                </p>
                <div className="mt-3 space-y-2">
                  <p className="text-xs font-medium text-[var(--ink)]">推荐挂到</p>
                  {recs.length ? (
                    recs.map(({ post, reason }) => (
                      <div
                        key={post.id}
                        className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--line)] bg-[#fffdfb] px-3 py-2 text-sm"
                      >
                        <span className="text-[var(--ink)]">
                          第{post.week}周 · {post.titleHint}
                        </span>
                        <span className="text-xs text-[var(--ink-soft)]">{reason}</span>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="ml-auto h-8 rounded-full border-[var(--ink)]/20 bg-white/70 px-3 text-xs"
                          disabled={insight.assignedPostIds.includes(post.id)}
                          onClick={() => assignInsight(insight.id, post.id)}
                        >
                          {insight.assignedPostIds.includes(post.id)
                            ? "已挂载"
                            : "采纳到该篇"}
                        </Button>
                      </div>
                    ))
                  ) : (
                    <p className="text-xs text-[var(--ink-soft)]">
                      近期没有未发布的笔记可挂。
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <ConfirmDialog
        open={Boolean(pendingDeleteId)}
        title="确定删除这条感悟？"
        message="删除后不可恢复。"
        confirmLabel="删除"
        cancelLabel="取消"
        danger
        onConfirm={() => {
          if (pendingDeleteId) deleteInsight(pendingDeleteId);
          setPendingDeleteId(null);
        }}
        onCancel={() => setPendingDeleteId(null)}
      />
    </div>
  );
}
