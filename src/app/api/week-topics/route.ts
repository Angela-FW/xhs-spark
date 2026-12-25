import { NextResponse } from "next/server";
import {
  CF_TEXT_MISSING_CREDS,
  hasCfTextCreds,
  runCfText,
} from "@/lib/cf-text";
import { textSimilarity } from "@/lib/editor-assistant";
import { clipPrompt, userPersonaPrompt } from "@/lib/persona-brief";
import { phraseWithin } from "@/lib/phrase";
import { requireUserForAi } from "@/lib/supabase-server";
import { GENERAL_TITLE_RULES, viralPlaybook } from "@/lib/viral-titles";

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
    presetId?: string;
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
  posts?: TopicIn[];
  usedTitles?: string[];
};

function clipChars(input: string, max: number): string {
  return phraseWithin(input, max) || "";
}

function compact(text: string): string {
  return text.replace(/[\s\p{P}｜|]/gu, "");
}

/** Why a model title can't be used, or "" when it is fine. */
const seriesPrefix = (title: string) => title.replace(/^求职第\d+天[｜|]/, "");

function titleProblem(title: string, personaLines: string[], others: string[]): string {
  const core = compact(seriesPrefix(title));
  if (core.length < 4) return "太短";
  if (/下一段|这一程|这一篇|往后$/.test(title)) return "空泛";
  for (const line of personaLines) {
    const field = compact(line);
    if (field.length >= 4 && (core === field || field.includes(core) || textSimilarity(core, field) >= 0.7)) {
      return "照搬了人设原话";
    }
  }
  for (const other of others) {
    const rest = compact(seriesPrefix(other));
    if (rest === core || textSimilarity(core, rest) >= 0.6) return "和已有标题太像";
  }
  return "";
}

function playbookBlock(presetId?: string): string {
  const book = viralPlaybook(presetId);
  const lines = ["【小红书爆款标题写法】", ...GENERAL_TITLE_RULES.map((rule) => `- ${rule}`)];
  if (book) {
    lines.push(
      `这个方向在小红书上的规律：${book.insight}`,
      "常用标题公式：",
      ...book.formulas.map((f) => `- ${f.name}：${f.pattern}`),
      `高互动选题角度（结合人设事实挑着用，不要照抄）：${book.angles.join("；")}`,
      `爆款标题范例（只学写法，不要照抄字句，事实必须来自人设）：${book.examples.slice(0, 12).join(" ｜ ")}`,
    );
  }
  return lines.join("\n");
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
    .slice(-60);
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
    .slice(-12)
    .map((note) => ({
      title: String(note.title || "").trim().slice(0, 40),
      excerpt: String(note.excerpt || "").trim().slice(0, 180),
      status: String(note.status || "").trim(),
    }))
    .filter((note) => note.title);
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
      "你是图文笔记策划。根据这个人设自己的栏目往下写，不要套用另一个人设的栏目。",
    "硬性规则：",
    "1. 只输出 JSON 数组，不要 markdown，不要解释。",
    '2. 每项格式：{"id":"...","titleHint":"...","angle":"..."}',
    "3. titleHint 最多 20 个字，必须在标点处收住，不能切在词或数字中间。求职日记写成「求职第N天｜一句完整的求职进度」，不要只写「求职第N天」。N 与占位标题里的天数一致，不能改早，也不能每次重算就往后加。进度写这段新的投递、面试、简历或结果，承接上一篇日记。不要写栏目名，不要写成「重启笔记」「求职干货」「求职干」「小日常」，也不要把更新频率写进标题。",
    "4. 每条只推进待生成条目里写明的那一个栏目，接已有笔记往下写，不换栏目。",
    "5. 已经出现过的天数、方法、场面不要再写一遍。",
    "6. 题材和边界以用户提示词为准。提示词里写了写什么、不写什么、多久一篇，就按那个来。",
    "7. 先从【已经生成或发布的笔记】理出这个人的故事线：现在走到哪一步，上一篇停在哪里，还有什么后续没交代。每条选题都是这条故事线合理的下一步，不另起炉灶，也不编人设和前文里没有的大事件（拿到 offer、入职、搬家、分手等）。还没发生的结果只写成打算或正在做的事，不替用户编「反馈很好」「拿到面试」这类结果。",
    "7b. 待生成条目里的「占位标题」只是本地占位，不要沿用它的字，也不要写成「栏目名｜…」「关键词｜…」的开头。只有「求职第N天｜」这类带天数的系列前缀要保留。",
    "8. titleHint 用小红书爆款标题的写法：具体的数字、时间或处境，口语，有一点反差、悬念或共鸣，让同类读者想点开。不要文艺腔，不要「往后」「真实焦虑」「这一程」「下一段」这类空泛的词，同一批的标题要用不同的公式。",
    "8b. 人设里的身份描述（如年龄、职业、背景、读者）是写作素材，不是标题。不要把它原样当标题，要写成这个人身上发生的一件具体的事。",
    "9. angle 用一两句说明这篇接在故事线的哪一步、写什么新进展，不超过 80 个字。",
    playbookBlock(persona.presetId),
  ].join("\n");
  const personaLines = [
    persona.background, persona.stage, persona.audience, persona.name, ...anchors, ...tags,
  ].map((line) => String(line || "").replace(/^#/, "").trim()).filter(Boolean);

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
    usedTitles.length ? `已用标题（新标题不能重复，也不能只换几个字）：${usedTitles.join(" ｜ ")}` : "",
    "待生成条目：",
    ...posts.map(
      (p, i) =>
        `${i + 1}. id=${p.id}; 栏目=${p.lane || ""}; 占位标题=${p.titleHint || ""}; format=${p.format || "story"}; phase=${p.phase ?? ""}`,
    ),
    `请输出长度为 ${posts.length} 的 JSON 数组，id 必须与上面一致。`,
  ]
    .filter(Boolean)
    .join("\n");

  const parse = (text: string) => {
    const parsed = extractJsonArray(text);
    if (!Array.isArray(parsed)) throw new Error("模型返回不是数组");
    const byId = new Map<string, { titleHint: string; angle: string }>();
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const row = item as { id?: string; titleHint?: string; title?: string; angle?: string };
      const topicId = String(row.id || "").trim();
      const titleHint = clipChars(String(row.titleHint || row.title || ""), 20);
      const angle = String(row.angle || "").trim().slice(0, 160);
      if (!topicId || !titleHint || !angle) continue;
      byId.set(topicId, { titleHint, angle });
    }
    return byId;
  };

  try {
    const accepted = new Map<string, { titleHint: string; angle: string }>();
    let model = "";
    let pending = posts;
    let nudge = "";
    for (let round = 0; round < 2 && pending.length; round++) {
      const result = await runCfText({
        system,
        user: nudge ? `${user}\n\n${nudge}` : user,
        maxTokens: 900,
        temperature: round ? 0.9 : 0.75,
      });
      model = result.model;
      let byId: Map<string, { titleHint: string; angle: string }>;
      try {
        byId = parse(result.text);
      } catch {
        continue;
      }
      const rejected: string[] = [];
      for (const p of pending) {
        const hit = byId.get(p.id);
        if (!hit) continue;
        const placeholder = String(p.titleHint || "").trim();
        let titleHint = hit.titleHint;
        if (placeholder && !/第\s*\d+/.test(placeholder) && titleHint.startsWith(placeholder)) {
          titleHint = titleHint.slice(placeholder.length).replace(/^[｜|:：\s]+/, "");
        }
        const others = [...usedTitles, ...[...accepted.values()].map((t) => t.titleHint)];
        const problem = titleProblem(titleHint, personaLines, others);
        if (problem) {
          rejected.push(`《${titleHint}》${problem}`);
          continue;
        }
        accepted.set(p.id, { titleHint, angle: hit.angle });
      }
      pending = pending.filter((p) => !accepted.has(p.id));
      nudge = pending.length
        ? `上一次这些标题不能用：${rejected.join("；") || "没有按 id 返回"}。只重写 id 为 ${pending.map((p) => p.id).join("、")} 的条目，换一个公式和一件更具体的事，仍然输出完整 JSON 数组。`
        : "";
    }

    const topics = posts.map((p) => {
      const hit = accepted.get(p.id);
      return { id: p.id, titleHint: hit?.titleHint || "", angle: hit?.angle || "" };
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
