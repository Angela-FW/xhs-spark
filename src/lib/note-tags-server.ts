import { runCfText } from "@/lib/cf-text";
import {
  assembleNoteTags,
  buildLocalNoteTags,
  MAX_NOTE_TAGS,
  parseModelTagBuckets,
  sanitizePersonaTags,
} from "@/lib/note-tags";
import type { CreatorPersona } from "@/lib/persona";
import { clipPrompt, userPersonaPrompt } from "@/lib/persona-brief";

const TAG_SYSTEM_PROMPT = [
  "你是小红书搜索流量编辑，按统一规则为这篇笔记生成搜索标签（最多 10 个）。",
  "所有标签都是为了让用户在小红书搜索具体问题、场景、人群时搜到这篇笔记。",
  "严格只输出一个 JSON 对象，不要解释、不要 Markdown 代码块：",
  '{"content":["..."],"audience":["..."],"domain":["..."],"format":["..."],"series":["..."]}',
  "五类规则（不带 # 号，每个词 2～8 个字，不加空格和标点）：",
  "1. content（3～5 个）：这篇笔记独有的具体事物、问题、岗位、单品、动作或痛点，必须在标题或正文里有依据，优先写成用户真会搜的说法（如「简历修改」「次卧改造」「油皮底妆」「AI产品经理」），严禁凭空编造未出现的话题。",
  "2. audience（1～2 个）：目标人群或作者身份词（如「30岁求职」「租房党」「新手司机」「早八党」「在职备考」）。",
  "3. domain（1～2 个）：账号所属大类词（如「求职」「家居」「美妆」「汽车」「职场日常」）。",
  "4. format（0～1 个）：带领域的笔记形式词（如「面试复盘」「收纳技巧」「空瓶测评」「用车避坑」），不要单写「干货」「经验」「攻略」。",
  "5. series（0～1 个）：给了合集名或系列名就填，没有就留空数组 []。",
  "禁止输出空泛词和内部规划词：不要「真实分享」「日常」「记录」「生活」「建议收藏」「必看」「小红书」，也不要近义词堆砌。",
].join("\n");

export async function generateNoteTagsWithLlm(input: {
  persona: CreatorPersona;
  title: string;
  body: string;
  angle?: string;
  format?: "story" | "tips" | "emotion" | string;
  collectionName?: string;
  instruction?: string;
  avoidTags?: string[];
  temperature?: number;
  signal?: AbortSignal;
}): Promise<string[]> {
  const personaBlock = clipPrompt(userPersonaPrompt(input.persona), 900);
  const pinned = sanitizePersonaTags(input.persona.noteTags, { allowVague: false, max: 3 });
  const localFallback = buildLocalNoteTags({
    persona: input.persona,
    post: {
      format: (input.format as "story" | "tips" | "emotion") || "story",
      pillar: "restart",
    },
    title: input.title,
    body: input.body,
    angle: input.angle,
    collectionName: input.collectionName,
  });

  const userLines = [
    input.instruction ? `【修改要求（最高优先级）】：${input.instruction}` : "",
    `【人设】：\n${personaBlock}`,
    pinned.length ? `【人设默认标签】：${pinned.join(" ")}` : "",
    input.collectionName ? `【合集/系列】：${input.collectionName}` : "",
    input.format ? `【笔记类型】：${input.format}` : "",
    `【标题】：${input.title}`,
    input.angle ? `【写作角度】：${input.angle}` : "",
    `【正文】：\n${input.body.slice(0, 1800)}`,
    input.avoidTags?.length
      ? `【当前已有标签（尽量换新词，不要原样照搬内容词）】：${input.avoidTags.join(" ")}`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const { text } = await runCfText({
    system: TAG_SYSTEM_PROMPT,
    user: userLines,
    temperature: input.temperature ?? 0.45,
    maxTokens: 280,
    signal: input.signal,
  });

  const parsed = parseModelTagBuckets(text);
  const corpus = `${input.title}\n${input.body}\n${input.angle ?? ""}`;

  // Merge model buckets with deterministic series & pinned fallback so structure never collapses.
  const seriesFallback = input.collectionName ? [input.collectionName] : [];
  const assembled = assembleNoteTags({
    buckets: {
      content: parsed.content,
      audience: parsed.audience,
      domain: parsed.domain,
      format: parsed.format,
      series: parsed.series?.length ? parsed.series : seriesFallback,
    },
    pinned: input.instruction ? [] : pinned,
    corpus,
    avoid: input.avoidTags,
    max: MAX_NOTE_TAGS,
  });

  if (assembled.length >= 5) return assembled;

  // Top up from local deterministic tags if model gave fewer than 5 valid grounded tags.
  const seen = new Set(assembled.map((t) => t.toLowerCase()));
  const merged = [...assembled];
  for (const tag of localFallback) {
    if (seen.has(tag.toLowerCase())) continue;
    seen.add(tag.toLowerCase());
    merged.push(tag);
    if (merged.length >= Math.min(8, MAX_NOTE_TAGS)) break;
  }
  return merged.slice(0, MAX_NOTE_TAGS);
}
