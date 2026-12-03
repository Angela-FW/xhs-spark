import { NextResponse } from "next/server";
import {
  CF_TEXT_MISSING_CREDS,
  hasCfTextCreds,
  runCfText,
} from "@/lib/cf-text";
import { requireUserForAi } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 60;

type NoteIn = { title?: string; excerpt?: string };

type Body = {
  persona?: {
    voice?: string;
    trustAnchors?: string[];
    noteTags?: string[];
    name?: string;
    background?: string;
    audience?: string;
  };
  notes?: NoteIn[];
};

function extractJsonObject(text: string): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(trimmed.slice(start, end + 1));
    }
    throw new Error("模型未返回 JSON");
  }
}

export async function POST(req: Request) {
  const gate = await requireUserForAi(req);
  if (!gate.ok) return gate.response;

  let input: Body;
  try {
    input = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (!hasCfTextCreds()) {
    return NextResponse.json({ error: CF_TEXT_MISSING_CREDS }, { status: 503 });
  }

  const notes = (input.notes || [])
    .slice(0, 8)
    .map((note) => ({
      title: String(note.title || "").trim().slice(0, 40),
      excerpt: String(note.excerpt || "").trim().slice(0, 220),
    }))
    .filter((note) => note.title);
  if (!notes.length) {
    return NextResponse.json({ error: "需要已发布笔记" }, { status: 400 });
  }

  const persona = input.persona || {};
  const anchors = (persona.trustAnchors || [])
    .map((item) => String(item).trim())
    .filter(Boolean)
    .slice(0, 8);
  const tags = (persona.noteTags || [])
    .map((item) => String(item).trim())
    .filter(Boolean)
    .slice(0, 12);

  const system = [
    "你根据已发布笔记，把真实调性和题材写回人设。只输出 JSON，不要 markdown。",
    '{"voice":"...","trustAnchors":["..."],"noteTags":["#..."]}',
    "voice：80～160 字，保留用户原来写明的边界（不要编、不要鸡汤、不要某类话题），再补上这些笔记里稳定的口气。",
    "trustAnchors：保留原有锚点，并加上笔记里反复出现的具体内容，每条不超过 20 字，最多 8 条。",
    "noteTags：保留原标签，可补充笔记里稳定的话题，最多 12 个，带 #。",
    "不要改名字、年龄、性别。不要把单篇里的偶然句子写成新的人设边界。",
  ].join("\n");

  const user = [
    persona.name ? `人设：${persona.name}` : "",
    persona.background ? `背景：${persona.background}` : "",
    persona.audience ? `读者：${persona.audience}` : "",
    persona.voice ? `当前语气与边界：${String(persona.voice).slice(0, 200)}` : "",
    anchors.length ? `当前信任锚点：\n${anchors.join("\n")}` : "当前信任锚点：无",
    tags.length ? `当前标签：${tags.join(" ")}` : "当前标签：无",
    "已发布笔记：",
    ...notes.map((note, index) => {
      const lines = [`${index + 1}. 《${note.title}》`];
      if (note.excerpt) lines.push(note.excerpt);
      return lines.join("\n");
    }),
  ]
    .filter(Boolean)
    .join("\n");

  try {
    const { text } = await runCfText({
      system,
      user,
      maxTokens: 700,
      temperature: 0.3,
    });
    const parsed = extractJsonObject(text) as {
      voice?: unknown;
      trustAnchors?: unknown;
      noteTags?: unknown;
    };
    const voice = String(parsed.voice || "").trim().slice(0, 200);
    const trustAnchors = Array.isArray(parsed.trustAnchors)
      ? parsed.trustAnchors.map((item) => String(item).trim()).filter(Boolean).slice(0, 8)
      : [];
    const noteTags = Array.isArray(parsed.noteTags)
      ? parsed.noteTags.map((item) => String(item).trim()).filter(Boolean).slice(0, 12)
      : [];
    if (!voice && !trustAnchors.length && !noteTags.length) {
      return NextResponse.json({ error: "模型没有写回人设" }, { status: 502 });
    }
    return NextResponse.json({ voice, trustAnchors, noteTags });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "人设回写失败";
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}
