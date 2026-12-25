"use client";

import { useEffect, useRef, useState } from "react";
import { LoaderCircle, Mic } from "lucide-react";
import { aiFetch } from "@/lib/ai-fetch";
import { withAuthHeaders } from "@/lib/auth-fetch";

const MAX_MS = 60_000;
const MIN_MS = 600;
const CANCEL_DRAG_PX = 70;

type Phase = "idle" | "starting" | "recording" | "sending";

function pickMime(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  return ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"].find((type) =>
    MediaRecorder.isTypeSupported(type),
  );
}

/** Hold to record, release to transcribe, drag up to cancel. */
export function VoiceInputButton({
  onText,
  onError,
  disabled,
}: {
  onText: (text: string) => void;
  onError: (message: string) => void;
  disabled?: boolean;
}) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [willCancel, setWillCancel] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const holding = useRef(false);
  const cancel = useRef(false);
  const startY = useRef(0);
  const startedAt = useRef(0);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const chunks = useRef<Blob[]>([]);
  const timer = useRef(0);
  const tick = useRef(0);
  const onTextRef = useRef(onText);
  const onErrorRef = useRef(onError);
  useEffect(() => {
    onTextRef.current = onText;
    onErrorRef.current = onError;
  });

  function release() {
    window.clearTimeout(timer.current);
    window.clearInterval(tick.current);
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    recorder.current = null;
  }

  useEffect(() => () => {
    holding.current = false;
    cancel.current = true;
    if (recorder.current?.state === "recording") recorder.current.stop();
    release();
  }, []);

  async function transcribe(blob: Blob) {
    setPhase("sending");
    try {
      const form = new FormData();
      const ext = blob.type.includes("mp4") ? "m4a" : blob.type.includes("ogg") ? "ogg" : "webm";
      form.append("audio", blob, `voice.${ext}`);
      const res = await aiFetch("/api/transcribe", {
        method: "POST",
        headers: await withAuthHeaders({}),
        body: form,
      });
      const data = (await res.json().catch(() => null)) as { text?: string; error?: string } | null;
      if (!res.ok || !data?.text) throw new Error(data?.error || "语音识别失败，请重试。");
      onTextRef.current(data.text);
    } catch (err) {
      onErrorRef.current(err instanceof Error ? err.message : "语音识别失败，请重试。");
    } finally {
      setPhase("idle");
    }
  }

  async function begin(e: React.PointerEvent<HTMLButtonElement>) {
    if (phase !== "idle" || disabled) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    holding.current = true;
    cancel.current = false;
    startY.current = e.clientY;
    setWillCancel(false);
    setPhase("starting");
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      holding.current = false;
      setPhase("idle");
      onErrorRef.current("当前浏览器不支持录音，请直接打字。");
      return;
    }
    let media: MediaStream;
    try {
      media = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      holding.current = false;
      setPhase("idle");
      const denied = err instanceof DOMException && (err.name === "NotAllowedError" || err.name === "SecurityError");
      onErrorRef.current(denied
        ? "没有麦克风权限。请在浏览器设置里允许使用麦克风后再试。"
        : "没有找到可用的麦克风。");
      return;
    }
    if (!holding.current) {
      // Let go while the permission prompt or microphone was still starting.
      media.getTracks().forEach((track) => track.stop());
      setPhase("idle");
      return;
    }
    stream.current = media;
    chunks.current = [];
    const mime = pickMime();
    const rec = new MediaRecorder(media, mime ? { mimeType: mime } : undefined);
    recorder.current = rec;
    rec.ondataavailable = (ev) => {
      if (ev.data.size) chunks.current.push(ev.data);
    };
    rec.onstop = () => {
      const type = rec.mimeType || mime || "audio/webm";
      const blob = new Blob(chunks.current, { type });
      const elapsed = Date.now() - startedAt.current;
      release();
      if (cancel.current) {
        setPhase("idle");
      } else if (elapsed < MIN_MS) {
        setPhase("idle");
        onErrorRef.current("按住说话，说完再松手。");
      } else {
        void transcribe(blob);
      }
    };
    startedAt.current = Date.now();
    setSeconds(0);
    rec.start();
    setPhase("recording");
    tick.current = window.setInterval(() => setSeconds(Math.floor((Date.now() - startedAt.current) / 1000)), 250);
    timer.current = window.setTimeout(finish, MAX_MS);
  }

  function finish() {
    holding.current = false;
    window.clearTimeout(timer.current);
    window.clearInterval(tick.current);
    if (recorder.current?.state === "recording") recorder.current.stop();
  }

  function move(e: React.PointerEvent<HTMLButtonElement>) {
    if (!holding.current) return;
    const away = startY.current - e.clientY > CANCEL_DRAG_PX;
    cancel.current = away;
    setWillCancel(away);
  }

  const recording = phase === "recording";
  const sending = phase === "sending";
  const label = sending ? "正在识别…"
    : recording ? (willCancel ? "松开取消" : `松开发送 · ${seconds}s（上滑取消）`)
      : phase === "starting" ? "准备麦克风…" : "按住说话";

  return (
    <button
      type="button"
      aria-label="按住说话，语音输入"
      disabled={disabled || sending}
      onPointerDown={(e) => void begin(e)}
      onPointerUp={finish}
      onPointerCancel={() => { cancel.current = true; finish(); }}
      onPointerMove={move}
      onContextMenu={(e) => e.preventDefault()}
      style={{ touchAction: "none", WebkitTouchCallout: "none", WebkitUserSelect: "none", userSelect: "none" }}
      className={`flex h-9 select-none items-center gap-1.5 rounded-full border px-3.5 text-sm transition-colors disabled:opacity-50 ${
        recording
          ? willCancel
            ? "border-[var(--danger)] bg-[var(--danger)]/10 text-[var(--danger)]"
            : "border-[var(--coral)] bg-[var(--coral)] text-white"
          : "border-[var(--ink)]/20 bg-white/70 text-[var(--ink)] hover:border-[var(--coral)]/55 hover:text-[var(--coral-deep)]"
      }`}
    >
      {sending || phase === "starting"
        ? <LoaderCircle className="size-4 animate-spin" />
        : <Mic className={`size-4 ${recording && !willCancel ? "animate-pulse" : ""}`} />}
      {label}
    </button>
  );
}
