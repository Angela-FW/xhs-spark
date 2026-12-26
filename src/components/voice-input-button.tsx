"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { LoaderCircle, Mic, Square, X } from "lucide-react";
import { aiFetch, LoginRequiredError } from "@/lib/ai-fetch";
import { withAuthHeaders } from "@/lib/auth-fetch";

const MAX_MS = 60_000;
const WARM_STREAM_MS = 30_000;
const TAP_TO_TOGGLE_MS = 280;
const CANCEL_DRAG_PX = 56;
const METER_INTERVAL_MS = 60;
const SPEECH_RMS_THRESHOLD = 0.016;
const PAUSE_SILENCE_MS = 580;
const MIN_CHUNK_SPEECH_MS = 650;
const LONG_CHUNK_SPEECH_MS = 3600;
const HARD_CHUNK_MS = 8500;
const WEB_SPEECH_STALL_MS = 1600;
const IDLE_LEVELS = [0.18, 0.26, 0.22, 0.26, 0.18];

export type VoicePhase = "idle" | "starting" | "recording" | "sending";
export type VoiceMode = "toggle" | "hold";

interface WebSpeechAlternative {
  transcript: string;
}

interface WebSpeechResult {
  readonly isFinal: boolean;
  readonly length: number;
  [index: number]: WebSpeechAlternative;
}

interface WebSpeechResultList {
  readonly length: number;
  [index: number]: WebSpeechResult;
}

interface WebSpeechEvent {
  readonly results: WebSpeechResultList;
}

interface WebSpeechErrorEvent {
  readonly error: string;
}

interface WebSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: WebSpeechEvent) => void) | null;
  onerror: ((ev: WebSpeechErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechCtor = new () => WebSpeechRecognition;

function getSpeechRecognitionCtor(): SpeechCtor | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechCtor;
    webkitSpeechRecognition?: SpeechCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

function pickMime(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  return ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"].find((type) =>
    MediaRecorder.isTypeSupported(type),
  );
}

export function joinTranscriptPieces(pieces: string[]): string {
  let out = "";
  for (const raw of pieces) {
    const piece = raw.trim();
    if (!piece) continue;
    if (!out) {
      out = piece;
      continue;
    }
    if (/[，。！？；：、,.!?;:\s]$/.test(out)) {
      out = /[a-zA-Z0-9]$/.test(out) && /^[a-zA-Z0-9]/.test(piece) ? `${out} ${piece}` : `${out}${piece}`;
    } else if (/[\u4e00-\u9fff]$/.test(out) || /^[\u4e00-\u9fff]/.test(piece)) {
      out = `${out}，${piece}`;
    } else {
      out = `${out} ${piece}`;
    }
  }
  return out;
}

export function formatVoiceTimer(seconds: number): string {
  const remaining = Math.max(0, Math.round(MAX_MS / 1000) - seconds);
  if (remaining <= 10) return `还剩 ${remaining}s`;
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

type SegmentHandle = {
  stopAndCollect: () => Promise<Blob>;
  abort: () => void;
};

function createSegmentRecorder(media: MediaStream): SegmentHandle {
  const mime = pickMime();
  const chunks: Blob[] = [];
  const rec = new MediaRecorder(media, mime ? { mimeType: mime } : undefined);
  let discarded = false;
  rec.ondataavailable = (ev) => {
    if (!discarded && ev.data.size > 0) chunks.push(ev.data);
  };
  const stopped = new Promise<Blob>((resolve) => {
    const done = () => {
      const type = rec.mimeType || mime || "audio/webm";
      resolve(new Blob(discarded ? [] : chunks, { type }));
    };
    rec.onstop = done;
    rec.onerror = done;
  });
  rec.start();
  return {
    stopAndCollect: () => {
      if (rec.state === "recording" || rec.state === "paused") {
        rec.stop();
      }
      return stopped;
    },
    abort: () => {
      discarded = true;
      if (rec.state === "recording" || rec.state === "paused") {
        rec.stop();
      }
    },
  };
}

async function requestTranscribe(blob: Blob, signal: AbortSignal): Promise<string> {
  const form = new FormData();
  const ext = blob.type.includes("mp4") ? "m4a" : blob.type.includes("ogg") ? "ogg" : "webm";
  form.append("audio", blob, `voice.${ext}`);
  const res = await aiFetch("/api/transcribe", {
    method: "POST",
    headers: await withAuthHeaders({}),
    body: form,
    signal,
  });
  const data = (await res.json().catch(() => null)) as { text?: string; error?: string } | null;
  if (!res.ok || !data?.text) {
    throw new Error(data?.error || "语音识别失败，请重试。");
  }
  return data.text.trim();
}

export type VoiceDictationOptions = {
  disabled?: boolean;
  onSessionStart: () => void;
  onSessionUpdate: (text: string, isFinal: boolean) => void;
  onSessionRefining?: () => void;
  onSessionCancel: () => void;
  onError: (message: string) => void;
};

export type VoiceDictationController = {
  phase: VoicePhase;
  mode: VoiceMode;
  willCancel: boolean;
  seconds: number;
  levels: number[];
  supported: boolean;
  disabled: boolean;
  toggleDesktop: () => void;
  finishToggle: () => void;
  cancel: () => void;
  onTouchPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => void;
  onTouchPointerMove: (e: React.PointerEvent<HTMLButtonElement>) => void;
  onTouchPointerUp: () => void;
  onTouchPointerCancel: () => void;
};

export function useVoiceDictation({
  disabled = false,
  onSessionStart,
  onSessionUpdate,
  onSessionRefining,
  onSessionCancel,
  onError,
}: VoiceDictationOptions): VoiceDictationController {
  const [phase, setPhase] = useState<VoicePhase>("idle");
  const [mode, setMode] = useState<VoiceMode>("toggle");
  const [willCancel, setWillCancel] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [levels, setLevels] = useState<number[]>(IDLE_LEVELS);
  const [supported, setSupported] = useState(true);

  const callbacksRef = useRef({
    onSessionStart,
    onSessionUpdate,
    onSessionRefining,
    onSessionCancel,
    onError,
  });
  useEffect(() => {
    callbacksRef.current = {
      onSessionStart,
      onSessionUpdate,
      onSessionRefining,
      onSessionCancel,
      onError,
    };
  });

  const phaseRef = useRef<VoicePhase>("idle");
  const modeRef = useRef<VoiceMode>("toggle");
  const sessionIdRef = useRef(0);
  const warmStreamRef = useRef<MediaStream | null>(null);
  const warmTimerRef = useRef(0);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const meterTimerRef = useRef(0);
  const maxTimerRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const activeSegmentRef = useRef<SegmentHandle | null>(null);
  const recognitionRef = useRef<WebSpeechRecognition | null>(null);

  const startedAtRef = useRef(0);
  const pressAtRef = useRef(0);
  const startYRef = useRef(0);
  const holdingTouchRef = useRef(false);
  const willCancelRef = useRef(false);

  const totalSpeechMsRef = useRef(0);
  const segmentSpeechMsRef = useRef(0);
  const silenceMsRef = useRef(0);
  const segmentStartedAtRef = useRef(0);

  const webSpeechWorkedRef = useRef(false);
  const webSpeechPreviewRef = useRef("");
  const chunkFallbackRef = useRef(false);
  const committedPiecesRef = useRef<string[]>([]);
  const chunkQueueRef = useRef<Promise<void>>(Promise.resolve());

  function updatePhase(next: VoicePhase) {
    phaseRef.current = next;
    setPhase(next);
  }

  function updateMode(next: VoiceMode) {
    modeRef.current = next;
    setMode(next);
  }

  const closeWarmStream = useCallback(() => {
    window.clearTimeout(warmTimerRef.current);
    warmStreamRef.current?.getTracks().forEach((track) => track.stop());
    warmStreamRef.current = null;
  }, []);

  const scheduleWarmClose = useCallback(() => {
    window.clearTimeout(warmTimerRef.current);
    warmTimerRef.current = window.setTimeout(() => {
      closeWarmStream();
    }, WARM_STREAM_MS);
  }, [closeWarmStream]);

  const stopRealtimeHandles = useCallback(() => {
    window.clearInterval(meterTimerRef.current);
    window.clearTimeout(maxTimerRef.current);
    if (recognitionRef.current) {
      recognitionRef.current.onresult = null;
      recognitionRef.current.onerror = null;
      recognitionRef.current.onend = null;
      try {
        recognitionRef.current.abort();
      } catch {
        // Ignore browser abort quirks.
      }
      recognitionRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setLevels(IDLE_LEVELS);
  }, []);

  const cancel = useCallback(() => {
    const prevPhase = phaseRef.current;
    if (prevPhase === "idle") return;
    sessionIdRef.current += 1;
    holdingTouchRef.current = false;
    willCancelRef.current = false;
    setWillCancel(false);
    abortRef.current?.abort();
    abortRef.current = null;
    activeSegmentRef.current?.abort();
    activeSegmentRef.current = null;
    stopRealtimeHandles();
    scheduleWarmClose();
    updatePhase("idle");
    callbacksRef.current.onSessionCancel();
  }, [scheduleWarmClose, stopRealtimeHandles]);

  useEffect(() => {
    const ok = Boolean(navigator.mediaDevices?.getUserMedia) && typeof MediaRecorder !== "undefined";
    if (!ok) {
      const id = window.setTimeout(() => setSupported(false), 0);
      return () => window.clearTimeout(id);
    }
    return undefined;
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && (phaseRef.current === "starting" || phaseRef.current === "recording")) {
        e.preventDefault();
        cancel();
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden" && phaseRef.current === "idle") {
        closeWarmStream();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("visibilitychange", onVisibility);
      sessionIdRef.current += 1;
      abortRef.current?.abort();
      activeSegmentRef.current?.abort();
      stopRealtimeHandles();
      closeWarmStream();
    };
  }, [cancel, closeWarmStream, stopRealtimeHandles]);

  function enqueueChunkBlob(blobPromise: Promise<Blob>, mySession: number, signal: AbortSignal) {
    chunkQueueRef.current = chunkQueueRef.current
      .then(async () => {
        const blob = await blobPromise;
        if (mySession !== sessionIdRef.current || blob.size < 1000) return;
        const piece = await requestTranscribe(blob, signal);
        if (mySession !== sessionIdRef.current || !piece) return;
        committedPiecesRef.current = [...committedPiecesRef.current, piece];
        const joined = joinTranscriptPieces(committedPiecesRef.current);
        if (joined) callbacksRef.current.onSessionUpdate(joined, false);
      })
      .catch((err) => {
        if (mySession !== sessionIdRef.current || signal.aborted) return;
        if (err instanceof LoginRequiredError) {
          const partial = joinTranscriptPieces(committedPiecesRef.current);
          sessionIdRef.current += 1;
          activeSegmentRef.current?.abort();
          activeSegmentRef.current = null;
          stopRealtimeHandles();
          scheduleWarmClose();
          updatePhase("idle");
          if (partial) callbacksRef.current.onSessionUpdate(partial, true);
          else callbacksRef.current.onSessionCancel();
          callbacksRef.current.onError(err.message);
        }
      });
  }

  const finishRecording = useCallback(() => {
    if (phaseRef.current !== "recording") return;
    const mySession = sessionIdRef.current;
    holdingTouchRef.current = false;
    willCancelRef.current = false;
    setWillCancel(false);

    const lastSeg = activeSegmentRef.current;
    activeSegmentRef.current = null;
    const lastSegSpeechMs = segmentSpeechMsRef.current;
    const totalSpeechMs = totalSpeechMsRef.current;
    const usedChunkFallback = chunkFallbackRef.current;
    const previewText = webSpeechPreviewRef.current.trim();
    const signal = abortRef.current?.signal ?? new AbortController().signal;

    stopRealtimeHandles();
    scheduleWarmClose();

    if (!lastSeg) {
      updatePhase("idle");
      callbacksRef.current.onSessionCancel();
      return;
    }

    if (!usedChunkFallback && totalSpeechMs < 160 && !previewText) {
      lastSeg.abort();
      updatePhase("idle");
      callbacksRef.current.onSessionCancel();
      callbacksRef.current.onError("没听到声音，请靠近麦克风再试。");
      return;
    }

    if (usedChunkFallback && totalSpeechMs < 160 && committedPiecesRef.current.length === 0) {
      lastSeg.abort();
      updatePhase("idle");
      callbacksRef.current.onSessionCancel();
      callbacksRef.current.onError("没听到声音，请靠近麦克风再试。");
      return;
    }

    updatePhase("sending");
    callbacksRef.current.onSessionRefining?.();

    void (async () => {
      try {
        const tailBlob = await lastSeg.stopAndCollect();
        if (mySession !== sessionIdRef.current) return;

        if (usedChunkFallback) {
          await chunkQueueRef.current;
          if (mySession !== sessionIdRef.current) return;
          const needTail =
            tailBlob.size >= 1000 &&
            (lastSegSpeechMs >= 200 || (committedPiecesRef.current.length === 0 && totalSpeechMs >= 160));
          if (needTail) {
            try {
              const tailText = await requestTranscribe(tailBlob, signal);
              if (mySession !== sessionIdRef.current) return;
              if (tailText) committedPiecesRef.current = [...committedPiecesRef.current, tailText];
            } catch (err) {
              if (mySession !== sessionIdRef.current) return;
              if (committedPiecesRef.current.length === 0) throw err;
            }
          }
          const finalJoined = joinTranscriptPieces(committedPiecesRef.current);
          if (!finalJoined) {
            updatePhase("idle");
            callbacksRef.current.onSessionCancel();
            callbacksRef.current.onError("没有听清，请再说一次。");
            return;
          }
          updatePhase("idle");
          callbacksRef.current.onSessionUpdate(finalJoined, true);
          return;
        }

        if (tailBlob.size < 1000) {
          updatePhase("idle");
          if (previewText) callbacksRef.current.onSessionUpdate(previewText, true);
          else {
            callbacksRef.current.onSessionCancel();
            callbacksRef.current.onError("没听到声音，请靠近麦克风再试。");
          }
          return;
        }

        try {
          const polished = await requestTranscribe(tailBlob, signal);
          if (mySession !== sessionIdRef.current) return;
          updatePhase("idle");
          callbacksRef.current.onSessionUpdate(polished || previewText, true);
        } catch (err) {
          if (mySession !== sessionIdRef.current) return;
          updatePhase("idle");
          if (previewText) {
            callbacksRef.current.onSessionUpdate(previewText, true);
            if (err instanceof LoginRequiredError) callbacksRef.current.onError(err.message);
          } else {
            callbacksRef.current.onSessionCancel();
            callbacksRef.current.onError(err instanceof Error ? err.message : "语音识别失败，请重试。");
          }
        }
      } catch (err) {
        if (mySession !== sessionIdRef.current) return;
        updatePhase("idle");
        callbacksRef.current.onSessionCancel();
        callbacksRef.current.onError(err instanceof Error ? err.message : "语音识别失败，请重试。");
      }
    })();
  }, [scheduleWarmClose, stopRealtimeHandles]);

  async function acquireStream(): Promise<MediaStream> {
    window.clearTimeout(warmTimerRef.current);
    const existing = warmStreamRef.current;
    if (existing && existing.getAudioTracks().length > 0 && existing.getAudioTracks().every((t) => t.readyState === "live")) {
      return existing;
    }
    closeWarmStream();
    const fresh = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    warmStreamRef.current = fresh;
    return fresh;
  }

  async function beginRecording(requestedMode: VoiceMode, allowWebSpeech: boolean) {
    if (phaseRef.current !== "idle" || disabled) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setSupported(false);
      callbacksRef.current.onError("当前浏览器不支持录音，请直接打字。");
      return;
    }

    const mySession = ++sessionIdRef.current;
    updateMode(requestedMode);
    willCancelRef.current = false;
    setWillCancel(false);
    setSeconds(0);
    updatePhase("starting");

    const authStartedAt = Date.now();
    let media: MediaStream;
    try {
      media = await acquireStream();
    } catch (err) {
      if (mySession !== sessionIdRef.current) return;
      holdingTouchRef.current = false;
      updatePhase("idle");
      const denied = err instanceof DOMException && (err.name === "NotAllowedError" || err.name === "SecurityError");
      callbacksRef.current.onError(
        denied ? "没有麦克风权限。请在浏览器设置里允许使用麦克风后再试。" : "没有找到可用的麦克风。",
      );
      return;
    }

    if (mySession !== sessionIdRef.current) {
      scheduleWarmClose();
      return;
    }

    // If a touch user released during a first-time permission dialog, keep the mic warm
    // so their next press starts instantaneously instead of recording an empty clip.
    if (requestedMode === "hold" && !holdingTouchRef.current) {
      const waitedForPrompt = Date.now() - authStartedAt > 350;
      scheduleWarmClose();
      updatePhase("idle");
      if (waitedForPrompt) {
        callbacksRef.current.onError("麦克风已就绪，按住即可开始说话。");
      }
      return;
    }

    const abortController = new AbortController();
    abortRef.current = abortController;

    totalSpeechMsRef.current = 0;
    segmentSpeechMsRef.current = 0;
    silenceMsRef.current = 0;
    webSpeechWorkedRef.current = false;
    webSpeechPreviewRef.current = "";
    committedPiecesRef.current = [];
    chunkQueueRef.current = Promise.resolve();

    const SpeechCtor = allowWebSpeech ? getSpeechRecognitionCtor() : null;
    chunkFallbackRef.current = !SpeechCtor;

    callbacksRef.current.onSessionStart();

    const now = Date.now();
    startedAtRef.current = now;
    segmentStartedAtRef.current = now;
    activeSegmentRef.current = createSegmentRecorder(media);
    updatePhase("recording");
    navigator.vibrate?.(10);

    for (const track of media.getAudioTracks()) {
      track.addEventListener(
        "ended",
        () => {
          if (mySession === sessionIdRef.current && phaseRef.current === "recording") {
            finishRecording();
          }
        },
        { once: true },
      );
    }

    if (SpeechCtor) {
      try {
        const rec = new SpeechCtor();
        rec.lang = "zh-CN";
        rec.continuous = true;
        rec.interimResults = true;
        const pastFinals: string[] = [];
        let runFinals: string[] = [];
        let runInterim = "";
        let fatalError = false;

        rec.onresult = (ev) => {
          if (mySession !== sessionIdRef.current || chunkFallbackRef.current) return;
          const finals: string[] = [];
          let interim = "";
          for (let i = 0; i < ev.results.length; i++) {
            const res = ev.results[i];
            const piece = (res?.[0]?.transcript ?? "").trim();
            if (!piece) continue;
            if (res.isFinal) finals.push(piece);
            else interim += piece;
          }
          runFinals = finals;
          runInterim = interim.trim();
          const allFinals = joinTranscriptPieces([...pastFinals, ...runFinals]);
          const combined =
            allFinals && runInterim
              ? joinTranscriptPieces([allFinals, runInterim])
              : allFinals || runInterim;
          if (!combined) return;
          webSpeechWorkedRef.current = true;
          webSpeechPreviewRef.current = combined;
          callbacksRef.current.onSessionUpdate(combined, false);
        };

        rec.onerror = (ev) => {
          if (mySession !== sessionIdRef.current) return;
          if (ev.error === "no-speech" || ev.error === "aborted") return;
          fatalError = true;
          if (!webSpeechWorkedRef.current && !chunkFallbackRef.current) {
            chunkFallbackRef.current = true;
            try {
              rec.abort();
            } catch {
              // Ignore.
            }
          }
        };

        rec.onend = () => {
          if (mySession !== sessionIdRef.current) return;
          if (runFinals.length) pastFinals.push(...runFinals);
          if (runInterim) pastFinals.push(runInterim);
          runFinals = [];
          runInterim = "";
          if (phaseRef.current === "recording" && !chunkFallbackRef.current && !fatalError) {
            try {
              rec.start();
            } catch {
              if (!webSpeechWorkedRef.current) chunkFallbackRef.current = true;
            }
          }
        };

        recognitionRef.current = rec;
        rec.start();
      } catch {
        chunkFallbackRef.current = true;
      }
    }

    try {
      const AudioCtx =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      if (ctx.state === "suspended") void ctx.resume().catch(() => {});
      const source = ctx.createMediaStreamSource(media);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const buf = new Uint8Array(analyser.fftSize);

      meterTimerRef.current = window.setInterval(() => {
        if (mySession !== sessionIdRef.current || phaseRef.current !== "recording") return;
        analyser.getByteTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) {
          const v = (buf[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / buf.length);
        const bar = Math.min(1, Math.max(0.14, rms * 7.5));
        setLevels((prev) => [...prev.slice(1), bar]);
        setSeconds(Math.floor((Date.now() - startedAtRef.current) / 1000));

        if (rms >= SPEECH_RMS_THRESHOLD) {
          totalSpeechMsRef.current += METER_INTERVAL_MS;
          segmentSpeechMsRef.current += METER_INTERVAL_MS;
          silenceMsRef.current = 0;
        } else {
          silenceMsRef.current += METER_INTERVAL_MS;
        }

        if (
          !webSpeechWorkedRef.current &&
          !chunkFallbackRef.current &&
          totalSpeechMsRef.current >= WEB_SPEECH_STALL_MS
        ) {
          chunkFallbackRef.current = true;
          if (recognitionRef.current) {
            recognitionRef.current.onresult = null;
            recognitionRef.current.onerror = null;
            recognitionRef.current.onend = null;
            try {
              recognitionRef.current.abort();
            } catch {
              // Ignore.
            }
            recognitionRef.current = null;
          }
        }

        if (chunkFallbackRef.current && activeSegmentRef.current) {
          const segAge = Date.now() - segmentStartedAtRef.current;
          const naturalPause =
            segmentSpeechMsRef.current >= MIN_CHUNK_SPEECH_MS &&
            silenceMsRef.current >= PAUSE_SILENCE_MS &&
            segAge >= 1000;
          const longClause =
            segmentSpeechMsRef.current >= LONG_CHUNK_SPEECH_MS &&
            silenceMsRef.current >= 240 &&
            segAge >= 5200;
          const hardCap = segmentSpeechMsRef.current >= MIN_CHUNK_SPEECH_MS && segAge >= HARD_CHUNK_MS;

          if (naturalPause || longClause || hardCap) {
            const prevSeg = activeSegmentRef.current;
            activeSegmentRef.current = createSegmentRecorder(media);
            segmentSpeechMsRef.current = 0;
            silenceMsRef.current = 0;
            segmentStartedAtRef.current = Date.now();
            enqueueChunkBlob(prevSeg.stopAndCollect(), mySession, abortController.signal);
          }
        }
      }, METER_INTERVAL_MS);
    } catch {
      // Fallback timer if Web Audio meter cannot initialize.
      meterTimerRef.current = window.setInterval(() => {
        if (mySession !== sessionIdRef.current || phaseRef.current !== "recording") return;
        totalSpeechMsRef.current += 250;
        segmentSpeechMsRef.current += 250;
        setSeconds(Math.floor((Date.now() - startedAtRef.current) / 1000));
      }, 250);
    }

    maxTimerRef.current = window.setTimeout(() => {
      if (mySession === sessionIdRef.current && phaseRef.current === "recording") {
        finishRecording();
      }
    }, MAX_MS);
  }

  function toggleDesktop() {
    if (disabled) return;
    if (phaseRef.current === "idle") {
      void beginRecording("toggle", true);
    } else if (phaseRef.current === "recording") {
      finishRecording();
    } else if (phaseRef.current === "starting") {
      cancel();
    }
  }

  function onTouchPointerDown(e: React.PointerEvent<HTMLButtonElement>) {
    if (disabled || phaseRef.current !== "idle") return;
    if (e.pointerType === "mouse") {
      void beginRecording("toggle", true);
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    holdingTouchRef.current = true;
    pressAtRef.current = Date.now();
    startYRef.current = e.clientY;
    willCancelRef.current = false;
    setWillCancel(false);
    void beginRecording("hold", false);
  }

  function onTouchPointerMove(e: React.PointerEvent<HTMLButtonElement>) {
    if (!holdingTouchRef.current || modeRef.current !== "hold") return;
    const away = startYRef.current - e.clientY > CANCEL_DRAG_PX;
    if (away !== willCancelRef.current) {
      willCancelRef.current = away;
      setWillCancel(away);
      if (away) navigator.vibrate?.(12);
    }
  }

  function onTouchPointerUp() {
    if (!holdingTouchRef.current) return;
    holdingTouchRef.current = false;
    if (willCancelRef.current) {
      cancel();
      return;
    }
    const heldMs = Date.now() - pressAtRef.current;
    if (heldMs < TAP_TO_TOGGLE_MS && (phaseRef.current === "starting" || phaseRef.current === "recording")) {
      updateMode("toggle");
      return;
    }
    if (phaseRef.current === "recording") {
      finishRecording();
    } else if (phaseRef.current === "starting") {
      cancel();
    }
  }

  function onTouchPointerCancel() {
    if (!holdingTouchRef.current) return;
    holdingTouchRef.current = false;
    cancel();
  }

  return {
    phase,
    mode,
    willCancel,
    seconds,
    levels,
    supported,
    disabled,
    toggleDesktop,
    finishToggle: finishRecording,
    cancel,
    onTouchPointerDown,
    onTouchPointerMove,
    onTouchPointerUp,
    onTouchPointerCancel,
  };
}

function VoiceWaveform({ levels, muted }: { levels: number[]; muted?: boolean }) {
  return (
    <span className="inline-flex h-4 items-center gap-0.5" aria-hidden="true">
      {levels.map((lv, idx) => (
        <span
          key={idx}
          style={{ height: `${Math.round(4 + (muted ? 0.15 : lv) * 12)}px` }}
          className="w-0.5 rounded-full bg-current transition-[height] duration-75"
        />
      ))}
    </span>
  );
}

/** Desktop control: click once to start speaking, click again to finish, Esc or X to cancel. */
export function DesktopVoiceControl({ voice }: { voice: VoiceDictationController }) {
  const { phase, seconds, levels, supported, disabled } = voice;

  if (!supported) {
    return (
      <span className="hidden text-xs text-[var(--ink-soft)] sm:inline">
        当前浏览器不支持语音输入
      </span>
    );
  }

  if (phase === "recording") {
    const nearLimit = seconds >= 50;
    return (
      <div className="hidden items-center gap-1.5 sm:flex">
        <button
          type="button"
          onClick={voice.toggleDesktop}
          aria-label="点击结束语音输入"
          className="flex h-9 items-center gap-2 rounded-full border border-[var(--coral)] bg-[var(--coral)] px-3.5 text-sm font-medium text-white shadow-xs transition-colors hover:bg-[var(--coral-deep)]"
        >
          <VoiceWaveform levels={levels} />
          <span className="tabular-nums">{formatVoiceTimer(seconds)}</span>
          <span className="inline-flex items-center gap-1">
            <Square className="size-3 fill-current" />
            {nearLimit ? "点击完成" : "点击结束"}
          </span>
        </button>
        <button
          type="button"
          onClick={voice.cancel}
          title="取消本次语音 (Esc)"
          aria-label="取消本次语音"
          className="flex h-9 items-center gap-1 rounded-full border border-[var(--ink)]/20 bg-white/80 px-2.5 text-xs text-[var(--ink-soft)] transition-colors hover:border-[var(--danger)]/40 hover:text-[var(--danger)]"
        >
          <X className="size-3.5" />
          取消
        </button>
      </div>
    );
  }

  const busy = phase === "starting" || phase === "sending";
  const label = phase === "sending" ? "正在校准…" : phase === "starting" ? "准备麦克风…" : "点击说话";

  return (
    <button
      type="button"
      disabled={disabled || phase === "sending"}
      onClick={voice.toggleDesktop}
      title="点击开始语音输入，说完再点一次结束"
      aria-label={label}
      className="hidden h-9 items-center gap-1.5 rounded-full border border-[var(--ink)]/20 bg-white/70 px-3.5 text-sm text-[var(--ink)] transition-colors hover:border-[var(--coral)]/55 hover:text-[var(--coral-deep)] disabled:opacity-50 sm:flex"
    >
      {busy ? <LoaderCircle className="size-4 animate-spin" /> : <Mic className="size-4 text-[var(--coral)]" />}
      {label}
    </button>
  );
}

/** Mobile bar below textarea: hold to talk with floating HUD above thumb, or quick-tap for hands-free mode. */
export function MobileVoiceBar({ voice }: { voice: VoiceDictationController }) {
  const { phase, mode, willCancel, seconds, levels, supported, disabled } = voice;

  if (!supported) return null;

  if (phase === "recording" && mode === "toggle") {
    return (
      <div className="flex items-center gap-2 sm:hidden">
        <button
          type="button"
          onClick={voice.finishToggle}
          className="flex h-11 flex-1 items-center justify-center gap-2 rounded-2xl border border-[var(--coral)] bg-[var(--coral)] px-4 text-sm font-medium text-white"
        >
          <VoiceWaveform levels={levels} />
          <span className="tabular-nums">{formatVoiceTimer(seconds)}</span>
          <span className="inline-flex items-center gap-1">
            <Square className="size-3 fill-current" />
            点击结束
          </span>
        </button>
        <button
          type="button"
          onClick={voice.cancel}
          aria-label="取消语音"
          className="flex h-11 items-center gap-1 rounded-2xl border border-[var(--ink)]/20 bg-white/80 px-3.5 text-sm text-[var(--ink-soft)]"
        >
          <X className="size-4" />
          取消
        </button>
      </div>
    );
  }

  const holding = phase === "recording" && mode === "hold";
  const sending = phase === "sending";
  const starting = phase === "starting";

  return (
    <div className="relative sm:hidden">
      {holding ? (
        <div
          role="status"
          className={`pointer-events-none absolute inset-x-3 bottom-full z-20 mb-2.5 flex items-center justify-between rounded-2xl border px-4 py-2.5 text-sm shadow-md transition-colors ${
            willCancel
              ? "border-[var(--danger)] bg-[#fff5f5] text-[var(--danger)]"
              : "border-[var(--line)] bg-[#fffdfb] text-[var(--ink)]"
          }`}
        >
          <div className="flex items-center gap-2.5">
            <span className={willCancel ? "text-[var(--danger)]" : "text-[var(--coral)]"}>
              <VoiceWaveform levels={levels} muted={willCancel} />
            </span>
            <span className="font-medium">
              {willCancel ? "松开即可取消" : "正在听 · 松开结束"}
            </span>
          </div>
          <span className="text-xs tabular-nums text-[var(--ink-soft)]">
            {willCancel ? "已移至取消区" : `${formatVoiceTimer(seconds)} · 上滑取消`}
          </span>
        </div>
      ) : null}

      <button
        type="button"
        disabled={disabled || sending}
        onPointerDown={voice.onTouchPointerDown}
        onPointerMove={voice.onTouchPointerMove}
        onPointerUp={voice.onTouchPointerUp}
        onPointerCancel={voice.onTouchPointerCancel}
        onContextMenu={(e) => e.preventDefault()}
        style={{
          touchAction: "none",
          WebkitTouchCallout: "none",
          WebkitUserSelect: "none",
          userSelect: "none",
        }}
        className={`flex h-11 w-full select-none items-center justify-center gap-2 rounded-2xl border px-4 text-sm font-medium transition-colors disabled:opacity-50 ${
          holding
            ? willCancel
              ? "border-[var(--danger)] bg-[var(--danger)]/10 text-[var(--danger)]"
              : "border-[var(--coral)] bg-[var(--coral)] text-white"
            : "border-[var(--ink)]/20 bg-white/75 text-[var(--ink)] active:bg-[var(--blush)]/50"
        }`}
      >
        {sending || starting ? (
          <LoaderCircle className="size-4 animate-spin" />
        ) : (
          <Mic className={`size-4 ${holding ? "" : "text-[var(--coral)]"}`} />
        )}
        <span>
          {sending
            ? "正在校准标点…"
            : starting
              ? "准备麦克风…"
              : holding
                ? willCancel
                  ? "松开取消"
                  : "松开结束（上滑取消）"
                : "按住说话"}
        </span>
        {phase === "idle" ? (
          <span className="text-xs font-normal text-[var(--ink-soft)]">· 轻点也可开始</span>
        ) : null}
      </button>
    </div>
  );
}
