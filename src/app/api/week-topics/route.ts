import { NextResponse } from "next/server";
import {
  CF_TEXT_MISSING_CREDS,
  hasCfTextCreds,
  runCfText,
} from "@/lib/cf-text";
import { clipPrompt, userPersonaPrompt } from "@/lib/persona-brief";
import { phraseWithin } from "@/lib/phrase";
import { requireUserForAi } from "@/lib/supabase-server";

export const runtime = "nodejs";

type TopicIn = {
  id: string;
  pillar?: string;
  format?: string;
  phase?: number;
  lane?: string;
  titleHint?: string;
};

type EarlierIn = {
  title?: string;
  excerpt?: string;
  status?: string;
};

type Body = {
  persona?: {
    name?: string;
    age?: number;
    gender?: string;
    stage?: string;
    voice?: string;
    audience?: string;
    background?: string;
    contentMix?: string;
    trustAnchors?: string[];
    noteTags?: string[];
  };
  phaseLabel?: string;
  phaseFocus?: string;
  planningPrompt?: string;
  earlier?: EarlierIn[];
  insights?: { text?: string; pillar?: string }[];
  posts?: TopicIn[];
  usedTitles?: string[];
};

function clipChars(input: string, max: number): string {
  return phraseWithin(input, max) || "";
}

function extractJsonArray(text: string): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("[");
    const end = trimmed.lastIndexOf("]");
    if (start >= 0 && end > start) {
      return JSON.parse(trimmed.slice(start, end + 1));
    }
    throw new Error("模型未返回 JSON 数组");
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

  const posts = Array.isArray(input.posts) ? input.posts.slice(0, 4) : [];
  if (!posts.length) {
    return NextResponse.json({ error: "需要 posts" }, { status: 400 });
  }

  const usedTitles = (input.usedTitles || [])
    .map((t) => String(t).trim())
    .filter(Boolean)
    .slice(0, 40);
  const persona = input.persona || {};
  const anchors = (persona.trustAnchors || [])
    .map((item) => String(item).trim())
    .filter(Boolean)
    .slice(0, 12);
  const tags = (persona.noteTags || [])
    .map((item) => String(item).trim())
    .filter(Boolean)
    .slice(0, 12);
  const earlier = (input.earlier || [])
    .slice(0, 12)
    .map((note) => ({
      title: String(note.title || "").trim().slice(0, 40),
      excerpt: String(note.excerpt || "").trim().slice(0, 180),
      status: String(note.status || "").trim(),
    }))
    .filter((note) => note.title);
  const insights = (input.insights || [])
    .map((item) => String(item.text || "").trim().slice(0, 240))
    .filter((text) => text.length >= 4)
    .slice(0, 8);
  const planningPrompt = String(input.planningPrompt || "").trim().slice(0, 1800);
  const promptBlock = clipPrompt(
    userPersonaPrompt({
      name: persona.name,
      age: persona.age,
      gender: persona.gender,
      background: persona.background,
      stage: persona.stage,
      voice: persona.voice,
      audience: persona.audience,
      trustAnchors: anchors,
      noteTags: tags,
    }),
    2000,
  );
  const system = [
    "先逐句读完用户自己写的人设提示词，再写选题。用户写明的节奏、题材、事实、不写什么、口气，优先于推荐路线的默认写法。",
    "推荐路线只决定栏目，以及这一栏怎样比上一篇更往前。不要把栏目模板写成另一套故事。",
    planningPrompt ||
      "你是小红书图文策划。根据这个人设自己的栏目往下写，不要套用另一个人设的栏目。",
    "硬性规则：",
    "1. 只输出 JSON 数组，不要 markdown，不要解释。",
    '2. 每项格式：{"id":"...","titleHint":"...","angle":"..."}',
    "3. titleHint 最多 20 个字，必须在标点处收住，不能切在词或数字中间。求职日记写成「求职第N天｜一句完整的求职进度」，不要只写「求职第N天」。N 与已排标题里的天数一致，不能改早，也不能每次重算就往后加。进度写这段新的投递、面试、简历或结果，承接上一篇日记。不要写栏目名，不要写成「重启笔记」「求职干货」「求职干」「小日常」，也不要把更新频率写进标题。",
    "4. 每条只推进待生成条目里写明的那一个栏目，接已有笔记往下写，不换栏目。",
    "5. 已经出现过的天数、方法、场面不要再写一遍。",
    "6. 题材和边界以用户提示词为准。提示词里写了写什么、不写什么、多久一篇，就按那个来。",
    "7. 若给了【灵感收集箱】，设计走向时要读。还没写进笔记的灵感，优先写进栏目对得上的那一篇，一条灵感只用一篇。用里面的事实，不要改成另一件事，也不要把无关的灵感硬塞进每一篇。",
    "8. angle 用一两句说明这篇怎么贴用户原话和用到的灵感，不超过 80 个字。",
  ].join("\n");

  const user = [
    `【用户自己写的人设提示词】生成前逐句读完，全部遵守：\n${promptBlock}`,
    input.phaseLabel || input.phaseFocus
      ? `当前爆款阶段：${input.phaseLabel || ""}。${input.phaseFocus || ""}`
      : "",
    earlier.length
      ? `已经生成或发布的笔记（按此往下写，禁止换个说法重复）：\n${earlier
          .map((note, index) => {
            const lines = [
              `${index + 1}. ${note.status === "published" ? "已发布" : "已写"}《${note.title}》`,
            ];
            if (note.excerpt) lines.push(note.excerpt);
            return lines.join("\n");
          })
          .join("\n")}`
      : "还没有已写笔记。按人设和爆款阶段写出这一周的开篇，彼此也不要撞题材。",
    usedTitles.length ? `已用标题：${usedTitles.join(" ｜ ")}` : "",
    insights.length
      ? `【灵感收集箱】还没写进笔记的素材。设计这一周的走向时，和栏目相关的用上，无关的跳过：\n${insights
          .map((text, index) => `${index + 1}. ${text}`)
          .join("\n")}`
      : "",
    "待生成条目：",
    ...posts.map(
      (p, i) =>
        `${i + 1}. id=${p.id}; 栏目=${p.lane || ""}; 已排标题=${p.titleHint || ""}; format=${p.format || "story"}; phase=${p.phase ?? ""}`,
    ),
    `请输出长度为 ${posts.length} 的 JSON 数组，id 必须与上面一致。`,
  ]
    .filter(Boolean)
    .join("\n");

  try {
    const { text, model } = await runCfText({
      system,
      user,
      maxTokens: 900,
      temperature: 0.75,
    });

    let parsed: unknown;
    try {
      parsed = extractJsonArray(text);
    } catch {
      return NextResponse.json({ error: "模型返回无法解析" }, { status: 502 });
    }

    if (!Array.isArray(parsed)) {
      return NextResponse.json({ error: "模型返回不是数组" }, { status: 502 });
    }

    const byId = new Map<string, { titleHint: string; angle: string }>();
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const row = item as {
        id?: string;
        titleHint?: string;
        title?: string;
        angle?: string;
      };
      const topicId = String(row.id || "").trim();
      const titleHint = clipChars(String(row.titleHint || row.title || ""), 20);
      const angle = String(row.angle || "")
        .trim()
        .slice(0, 160);
      if (!topicId || !titleHint || !angle) continue;
      byId.set(topicId, { titleHint, angle });
    }

    const topics = posts.map((p) => {
      const hit = byId.get(p.id);
      return {
        id: p.id,
        titleHint: hit?.titleHint || "",
        angle: hit?.angle || "",
      };
    });

    if (!topics.some((t) => t.titleHint && t.angle)) {
      return NextResponse.json({ error: "模型未生成有效选题" }, { status: 502 });
    }

    return NextResponse.json({ topics, model });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "选题失败";
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}
