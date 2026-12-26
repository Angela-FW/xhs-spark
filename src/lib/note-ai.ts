import {
  buildBody,
  diaryBodyMissesDay,
  generateNoteFromPost,
  humanAngle,
  type GeneratedNote,
} from "@/lib/note-gen";
import { aiFetch, LoginRequiredError } from "@/lib/ai-fetch";
import { withAuthHeaders } from "@/lib/auth-fetch";
import type { CollectionSeriesContext } from "@/lib/collection-series";
import type { CreatorPersona } from "@/lib/persona";
import { userPersonaPrompt } from "@/lib/persona-brief";
import type { CalendarPost } from "@/lib/year-calendar";

const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 600;

export type NoteBodyResult = {
  body: string;
  tags?: string[];
  source: "ai" | "local";
  attempts: number;
  error?: string;
  /** The free quota ran out; signing in is the way forward. */
  loginRequired?: boolean;
};

function sleep(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function fetchNoteBodyOnce(
  post: CalendarPost,
  persona: CreatorPersona,
  title: string,
  extraNote: string,
  previousBody?: string,
  preserveUserEdit = false,
  series?: CollectionSeriesContext | null,
  collectionName?: string,
): Promise<{ body: string; tags?: string[] }> {
  const res = await aiFetch("/api/note-generate", {
    method: "POST",
    headers: await withAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({
      title,
      angle: post.angle ? humanAngle(post.angle) : "",
      format: post.format,
      pillar: post.pillar,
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
      collectionName: collectionName || series?.name || undefined,
      series: series && (series.earlier.length || series.sections?.length) ? series : undefined,
    }),
  });

  const data = (await res.json().catch(() => null)) as {
    body?: string;
    tags?: string[];
    error?: string;
  } | null;

  if (!res.ok || !data?.body?.trim()) {
    throw new Error(data?.error || `生成失败（${res.status}）`);
  }
  const body = data.body.trim();
  if (!preserveUserEdit && diaryBodyMissesDay(title, body)) {
    throw new Error("正文天数和标题不一致");
  }
  return {
    body,
    tags: Array.isArray(data.tags) && data.tags.length ? data.tags : undefined,
  };
}

/** Try site text model up to 3 times; then fall back to local templates. */
export async function generateNoteBodyWithRetry(
  post: CalendarPost,
  persona: CreatorPersona,
  title: string,
  extraNote: string,
  bodySeed = 0,
  previousBody?: string,
  preserveUserEdit = false,
  series?: CollectionSeriesContext | null,
  collectionName?: string,
): Promise<NoteBodyResult> {
  let lastError = "";
  let needLogin = false;

  const attempts = preserveUserEdit ? 1 : MAX_ATTEMPTS;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const { body, tags } = await fetchNoteBodyOnce(
        post,
        persona,
        title,
        extraNote,
        previousBody,
        preserveUserEdit,
        series,
        collectionName,
      );
      return { body, tags, source: "ai", attempts: attempt };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      if (err instanceof LoginRequiredError) {
        if (preserveUserEdit && previousBody?.trim()) {
          needLogin = true;
          break;
        }
        return {
          body: buildBody(post, persona, extraNote, title, bodySeed, series?.sections),
          source: "local",
          attempts: attempt,
          error: lastError,
          loginRequired: true,
        };
      }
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
      error: needLogin ? lastError : "已把补充接在文末，你改过的正文没有重写",
      loginRequired: needLogin || undefined,
    };
  }

  return {
    body: buildBody(post, persona, extraNote, title, bodySeed, series?.sections),
    source: "local",
    attempts: MAX_ATTEMPTS,
    error: lastError || "模型暂时不可用",
  };
}

/** Full note shell + AI/local body + contextual search tags. */
export async function generateNoteBodyForPost(
  post: CalendarPost,
  persona: CreatorPersona,
  extraNote: string,
  title: string,
  bodySeed = 0,
  keepTitles?: string[],
  previousBody?: string,
  preserveUserEdit = false,
  series?: CollectionSeriesContext | null,
  collectionName?: string,
): Promise<{ note: GeneratedNote; result: NoteBodyResult }> {
  const resolvedCollection = collectionName || series?.name || undefined;
  const base = generateNoteFromPost(
    post,
    persona,
    extraNote,
    title,
    bodySeed,
    resolvedCollection,
  );
  const result = await generateNoteBodyWithRetry(
    post,
    persona,
    title,
    extraNote,
    bodySeed,
    previousBody,
    preserveUserEdit,
    series,
    resolvedCollection,
  );
  return {
    note: {
      ...base,
      titles: keepTitles?.length ? keepTitles : base.titles,
      body: result.body,
      tags: result.tags?.length ? result.tags : base.tags,
    },
    result,
  };
}

/** Weave inspirations the user picked into the current body, keeping the rest of their text. */
export async function polishInsightsIntoBody(input: {
  persona: CreatorPersona;
  title: string;
  titles: string[];
  body: string;
  insights: string[];
  signal?: AbortSignal;
}): Promise<string> {
  const picked = input.insights.map((text, i) => `${i + 1}. ${text.slice(0, 300)}`).join("\n");
  const instruction = input.body.trim()
    ? `把下面这些灵感润色后自然地写进正文：放到最合适的位置，改成和正文一样的口吻，事实不要改。正文原有的句子尽量保留，只做衔接需要的小改动。\n${picked}`
    : `根据标题和下面这些灵感写一篇正文，事实不要改：\n${picked}`;
  const res = await aiFetch("/api/editor-assist", {
    method: "POST",
    signal: input.signal,
    headers: await withAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({
      kind: "body",
      instruction,
      title: input.title,
      titles: input.titles,
      body: input.body,
      context: userPersonaPrompt(input.persona).slice(0, 1200),
    }),
  });
  const data = (await res.json().catch(() => null)) as { text?: string; error?: string } | null;
  if (!res.ok || !data?.text?.trim()) throw new Error(data?.error || "灵感没能写进正文，请重试。");
  return data.text.trim();
}
