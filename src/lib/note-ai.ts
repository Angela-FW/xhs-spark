import {
  buildBody,
  generateNoteFromPost,
  humanAngle,
  type GeneratedNote,
} from "@/lib/note-gen";
import { withAuthHeaders } from "@/lib/auth-fetch";
import type { CollectionSeriesContext } from "@/lib/collection-series";
import type { CreatorPersona } from "@/lib/persona";
import type { CalendarPost } from "@/lib/year-calendar";

const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 600;

export type NoteBodyResult = {
  body: string;
  source: "ai" | "local";
  attempts: number;
  error?: string;
};

export type NoteInsightFact = {
  id: string;
  raw?: string;
  polished?: string;
  assignedPostIds?: string[];
};

function sleep(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function tidyFact(value: string | undefined): string {
  return (value || "").replace(/[ \t]+\n/g, "\n").trim();
}

/** Prefer original 灵感原文, then polished material, then summary. */
export function materialsForPrompt(
  post: CalendarPost,
  insights?: NoteInsightFact[],
): string[] {
  const out: string[] = [];
  for (const m of post.materials) {
    const insight = m.sourceInsightId
      ? insights?.find((i) => i.id === m.sourceInsightId)
      : undefined;
    const raw = tidyFact(insight?.raw);
    const polished = tidyFact(m.polished || insight?.polished);
    const summary = tidyFact(m.summary);
    const t =
      (raw && raw.length >= polished.length ? raw : "") ||
      polished ||
      raw ||
      summary;
    if (t) out.push(t);
  }
  return out.slice(0, 8);
}

function inboxForPrompt(
  post: CalendarPost,
  insights?: NoteInsightFact[],
): string[] {
  const attached = new Set(
    post.materials
      .map((item) => item.sourceInsightId)
      .filter((id): id is string => Boolean(id)),
  );
  const out: string[] = [];
  for (const insight of insights ?? []) {
    if (insight.id && attached.has(insight.id)) continue;
    if ((insight.assignedPostIds || []).some((id) => id && id !== post.id)) continue;
    const text = tidyFact(insight.raw) || tidyFact(insight.polished);
    if (text.length < 4) continue;
    if (out.includes(text)) continue;
    out.push(text.slice(0, 240));
    if (out.length >= 6) break;
  }
  return out;
}

async function fetchNoteBodyOnce(
  post: CalendarPost,
  persona: CreatorPersona,
  title: string,
  extraNote: string,
  previousBody?: string,
  insights?: NoteInsightFact[],
  preserveUserEdit = false,
  series?: CollectionSeriesContext | null,
): Promise<string> {
  const res = await fetch("/api/note-generate", {
    method: "POST",
    headers: await withAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({
      title,
      angle: post.angle ? humanAngle(post.angle) : "",
      format: post.format,
      pillar: post.pillar,
      materials: materialsForPrompt(post, insights),
      inbox: inboxForPrompt(post, insights),
      persona: {
        name: persona.name,
        age: persona.age,
        gender: persona.gender,
        stage: persona.stage,
        voice: persona.voice,
        audience: persona.audience,
        background: persona.background,
        contentMix: persona.contentMix,
        trustAnchors: persona.trustAnchors.slice(0, 12),
        noteTags: persona.noteTags.slice(0, 12),
      },
      extraNote,
      previousBody: previousBody?.trim() || undefined,
      preserveUserEdit,
      series: series && (series.earlier.length || series.sections?.length) ? series : undefined,
    }),
  });

  const data = (await res.json().catch(() => null)) as {
    body?: string;
    error?: string;
  } | null;

  if (!res.ok || !data?.body?.trim()) {
    throw new Error(data?.error || `生成失败（${res.status}）`);
  }
  return data.body.trim();
}

/** Try site text model up to 3 times; then fall back to local templates. */
export async function generateNoteBodyWithRetry(
  post: CalendarPost,
  persona: CreatorPersona,
  title: string,
  extraNote: string,
  bodySeed = 0,
  previousBody?: string,
  insights?: NoteInsightFact[],
  preserveUserEdit = false,
  series?: CollectionSeriesContext | null,
): Promise<NoteBodyResult> {
  let lastError = "";

  const attempts = preserveUserEdit ? 1 : MAX_ATTEMPTS;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const body = await fetchNoteBodyOnce(
        post,
        persona,
        title,
        extraNote,
        previousBody,
        insights,
        preserveUserEdit,
        series,
      );
      return { body, source: "ai", attempts: attempt };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      if (attempt < attempts) {
        await sleep(RETRY_DELAY_MS * attempt);
      }
    }
  }

  if (preserveUserEdit && previousBody?.trim()) {
    const base = previousBody.trim();
    const fact = extraNote.trim();
    return {
      body: fact && !base.includes(fact) ? `${base}\n\n${fact}` : base,
      source: "local",
      attempts,
      error: "已把补充接在文末，你改过的正文没有重写",
    };
  }

  return {
    body: buildBody(post, persona, extraNote, title, bodySeed, series?.sections),
    source: "local",
    attempts: MAX_ATTEMPTS,
    error: lastError || "模型暂时不可用",
  };
}

/** Full note shell + AI/local body. Titles stay local. */
export async function generateNoteBodyForPost(
  post: CalendarPost,
  persona: CreatorPersona,
  extraNote: string,
  title: string,
  bodySeed = 0,
  keepTitles?: string[],
  previousBody?: string,
  insights?: NoteInsightFact[],
  preserveUserEdit = false,
  series?: CollectionSeriesContext | null,
): Promise<{ note: GeneratedNote; result: NoteBodyResult }> {
  const base = generateNoteFromPost(
    post,
    persona,
    extraNote,
    title,
    bodySeed,
  );
  const result = await generateNoteBodyWithRetry(
    post,
    persona,
    title,
    extraNote,
    bodySeed,
    previousBody,
    insights,
    preserveUserEdit,
    series,
  );
  return {
    note: {
      ...base,
      titles: keepTitles?.length ? keepTitles : base.titles,
      body: result.body,
    },
    result,
  };
}
