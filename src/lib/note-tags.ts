import type { CreatorPersona } from "./persona";
import type { CalendarPost } from "./year-calendar";

export const MAX_NOTE_TAGS = 10;

export type TagBuckets = {
  /** 3–5 specific objects, problems, roles, or scenes from THIS note. */
  content?: string[];
  /** 1–2 crowd / identity tags from persona age, stage, or target reader. */
  audience?: string[];
  /** 1–2 core vertical tags from persona direction. */
  domain?: string[];
  /** 0–1 compound note-type tag such as 求职干货, 化妆教程, 空瓶测评. */
  format?: string[];
  /** 0–1 collection / series tag such as 求职日记. */
  series?: string[];
};

const INTERNAL_COLUMN_WORDS = new Set([
  "重启叙事",
  "双非与年龄",
  "简历与作品",
  "面试现场",
  "拒信与复盘",
  "选择与边界",
  "生活进展",
  "建立信任",
  "简历与焦虑",
  "offer与试岗",
  "叙事收束",
  "站稳脚跟",
  "能力与协作",
  "影响与晋升",
  "长期主义",
  "认识我",
  "日常深挖",
  "关系与选择",
  "一年回望",
  "破冰认识我",
  "价值站稳",
  "互动加深",
  "长线经营",
  "小日常",
  "本周工作",
  "创作日常",
  "我的创作者人设",
  "自定义",
]);

const SPAM_TAG_WORDS = new Set([
  "小红书",
  "小红书成长笔记",
  "小红书助手",
  "薯队长",
  "流量密码",
  "热门",
  "上热门",
  "涨粉",
  "必看",
  "建议收藏",
  "果断收藏",
  "绝绝子",
  "yyds",
  "宝藏",
  "干货",
  "经验",
  "攻略",
  "教程",
  "测评",
  "合集",
  "复盘",
  "清单",
  "指南",
]);

const VAGUE_TAG_WORDS = new Set([
  "真实分享",
  "日常",
  "记录",
  "分享",
  "打卡",
  "随笔",
  "碎碎念",
  "感悟",
  "生活",
  "今天",
  "每日分享",
  "日常分享",
  "生活碎片",
  "日常记录",
  "我的日常",
  "慢慢生活",
  "生活与工作",
  "普通人",
  "成长",
  "加油",
  "坚持",
]);

const STOP_BIGRAMS = new Set([
  "自己", "一个", "这个", "那个", "怎么", "什么", "没有", "可以",
  "今天", "现在", "我们", "你们", "他们", "真的", "就是", "还是",
  "已经", "因为", "所以", "如果", "但是", "然后", "或者", "一下",
  "一点", "一些", "开始", "觉得", "时候", "事情", "需要", "准备",
]);

const TITLE_STOP_WORDS = new Set([
  "今天", "终于", "居然", "原来", "其实", "这一周", "这周", "本周",
  "最近", "一次", "一个", "一件", "怎么", "如何", "为什么", "之后",
  "以后", "开始", "继续", "还是", "真的", "我的", "自己",
]);

/** Clean a raw tag token into a bare 2–10 char word (without `#`), or `""` if invalid. */
export function normalizeTagWord(raw: string): string {
  let text = String(raw || "")
    .trim()
    .replace(/^\s*(?:[-*•]|\d+[.、)）:：])\s*/, "")
    .replace(/^[#＃「『《【“"'(\s]+|[#＃」』》】”"')\s]+$/g, "")
    .replace(/(\d{2})\+/g, "$1岁");
  text = text.replace(/[^\p{L}\p{N}]/gu, "");
  if (!text || /^\d+$/.test(text)) return "";
  if (/^(?:第\d+[天周步次篇]|新观察\d+)/.test(text)) return "";
  const len = Array.from(text).length;
  if (len < 2 || len > 10) return "";
  return text;
}

function isBlockedWord(word: string, allowVague = false): boolean {
  const low = word.toLowerCase();
  if (INTERNAL_COLUMN_WORDS.has(word) || INTERNAL_COLUMN_WORDS.has(low)) return true;
  if (SPAM_TAG_WORDS.has(word) || SPAM_TAG_WORDS.has(low)) return true;
  if (!allowVague && (VAGUE_TAG_WORDS.has(word) || VAGUE_TAG_WORDS.has(low))) return true;
  return false;
}

function intentStem(word: string): string {
  const low = word.toLowerCase();
  const stripped = low.replace(/(?:分享|心得|记录|日常|经验|指南|攻略)$/, "");
  return Array.from(stripped).length >= 2 ? stripped : low;
}

function compactCorpus(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

function cjkBigrams(word: string): string[] {
  const chars = Array.from(word);
  const out: string[] = [];
  for (let i = 0; i < chars.length - 1; i++) {
    const pair = chars[i] + chars[i + 1];
    if (/^[\u4e00-\u9fff]{2}$/.test(pair) && !STOP_BIGRAMS.has(pair)) {
      out.push(pair);
    }
  }
  return out;
}

/** True when a content tag can be traced to words in this note's title, body, or angle. */
export function isContentTagGrounded(word: string, rawCorpus: string): boolean {
  const corpus = compactCorpus(rawCorpus);
  if (Array.from(corpus).length < 6) return true;

  const stripped = word
    .replace(/^(?:如何|怎么|怎样|我的|新手|低成本|打工人|普通人)/, "")
    .replace(/(?:攻略|指南|经验|分享|复盘|日常|日记|记录|技巧|方法|教程|心得|避坑|合集|清单|准备|总结|实操|问题)$/, "");
  const core = (Array.from(stripped).length >= 2 ? stripped : word).toLowerCase();

  if (corpus.includes(core)) return true;

  const asciiTokens = core.match(/[a-z0-9]{2,}/g) ?? [];
  for (const token of asciiTokens) {
    if (!/^\d+$/.test(token) && corpus.includes(token)) return true;
  }

  for (const gram of cjkBigrams(core)) {
    if (corpus.includes(gram)) return true;
  }

  return false;
}

/** Sanitize persona-level default tags (on load or when user edits persona form). */
export function sanitizePersonaTags(
  rawTags: string[],
  options: { allowVague?: boolean; max?: number } = {},
): string[] {
  const max = options.max ?? 6;
  const allowVague = Boolean(options.allowVague);
  const words: string[] = [];
  const seenExact = new Set<string>();
  const seenStem = new Set<string>();

  for (const raw of rawTags) {
    const word = normalizeTagWord(raw);
    if (!word || isBlockedWord(word, allowVague)) continue;
    const low = word.toLowerCase();
    const stem = intentStem(word);
    if (seenExact.has(low) || seenStem.has(stem)) continue;
    if (
      words.some(
        (kept) =>
          Array.from(kept).length >= 2 &&
          (kept.toLowerCase().includes(low) || low.includes(kept.toLowerCase())),
      )
    ) {
      continue;
    }
    seenExact.add(low);
    seenStem.add(stem);
    words.push(word);
    if (words.length >= max) break;
  }

  return words.map((w) => `#${w}`);
}

type TaggedEntry = {
  word: string;
  role: "content" | "audience" | "domain" | "format" | "series";
  allowVague?: boolean;
};

/**
 * Assemble up to 10 Xiaohongshu search tags across the 5 unified categories,
 * enforcing grounding, blacklist, substring/stem deduplication, and root diversity.
 */
export function assembleNoteTags(input: {
  buckets: TagBuckets;
  pinned?: string[];
  corpus?: string;
  avoid?: string[];
  max?: number;
}): string[] {
  const max = Math.min(MAX_NOTE_TAGS, Math.max(1, input.max ?? MAX_NOTE_TAGS));
  const corpus = input.corpus ?? "";
  const avoidSet = new Set(
    (input.avoid ?? []).map((t) => normalizeTagWord(t).toLowerCase()).filter(Boolean),
  );

  const cleanList = (
    list: string[] | undefined,
    role: TaggedEntry["role"],
    limit: number,
    allowVague = false,
  ): TaggedEntry[] => {
    const rawItems = (list ?? [])
      .map((raw) => normalizeTagWord(raw))
      .filter((word) => {
        if (!word || isBlockedWord(word, allowVague)) return false;
        if (role === "content" && corpus && !isContentTagGrounded(word, corpus)) return false;
        return true;
      });
    // Deprioritize `avoid` tags when regenerating so fresh tags win first.
    const sorted = avoidSet.size && role !== "series"
      ? [
          ...rawItems.filter((w) => !avoidSet.has(w.toLowerCase())),
          ...rawItems.filter((w) => avoidSet.has(w.toLowerCase())),
        ]
      : rawItems;
    return sorted.slice(0, limit * 2).map((word) => ({ word, role, allowVague }));
  };

  const seriesCandidates = cleanList(input.buckets.series, "series", 1);
  const pinnedDomain = cleanList((input.pinned ?? []).slice(0, 2), "domain", 2, true);
  const domainCandidates = [
    ...pinnedDomain,
    ...cleanList(input.buckets.domain, "domain", 2),
  ];
  const audienceCandidates = cleanList(input.buckets.audience, "audience", 2);
  const contentCandidates = cleanList(input.buckets.content, "content", 6);
  const formatCandidates = cleanList(input.buckets.format, "format", 2);

  const kept: TaggedEntry[] = [];
  const seenExact = new Set<string>();
  const seenStem = new Set<string>();
  const rootCounts = new Map<string, number>();

  const roleLimits: Record<TaggedEntry["role"], number> = {
    series: 1,
    domain: 2,
    audience: 2,
    content: 5,
    format: 1,
  };
  const roleCount = (role: TaggedEntry["role"]) =>
    kept.filter((item) => item.role === role).length;

  const bumpRoots = (word: string, delta: number) => {
    for (const gram of cjkBigrams(word)) {
      if (gram.endsWith("岁") || gram === "日记") continue;
      rootCounts.set(gram, (rootCounts.get(gram) ?? 0) + delta);
    }
  };

  const tryAdd = (entry: TaggedEntry): void => {
    const { word, role } = entry;
    const low = word.toLowerCase();
    if (seenExact.has(low)) return;

    const stem = role === "series" ? `series:${low}` : intentStem(word);
    if (seenStem.has(stem)) return;

    // #30岁求职 and #35岁求职 compete for the same searcher; keep one age bracket.
    const ageless = word.replace(/^\d+岁/, "");
    if (ageless !== word && kept.some((k) => k.word.replace(/^\d+岁/, "") === ageless)) return;

    // Substring containment check against already-kept entries (runs before role-count cap
    // so a more specific compound like #简历投递 can upgrade bare #简历 in-place).
    for (let i = 0; i < kept.length; i++) {
      const existing = kept[i];
      const exLow = existing.word.toLowerCase();
      if (existing.role === "series" || role === "series") continue;

      if (exLow.includes(low)) {
        const compounds = kept.filter(
          (k) => k.role !== "series" && k.word.toLowerCase().includes(low),
        ).length;
        if (role === "domain" && Array.from(word).length <= 3 && compounds <= 1) {
          continue;
        }
        return;
      }

      if (low.includes(exLow)) {
        if (existing.role === "domain" && Array.from(existing.word).length <= 3) {
          continue;
        }
        if (Array.from(word).length <= 8 && existing.role === role) {
          seenExact.delete(exLow);
          seenStem.delete(intentStem(existing.word));
          bumpRoots(existing.word, -1);
          kept[i] = entry;
          seenExact.add(low);
          seenStem.add(stem);
          bumpRoots(word, 1);
          return;
        }
        return;
      }
    }

    if (roleCount(role) >= roleLimits[role]) return;

    if (role !== "series") {
      const grams = cjkBigrams(word).filter((g) => !g.endsWith("岁") && g !== "日记");
      const maxSameRoot = role === "content" ? 1 : 2;
      if (grams.some((g) => (rootCounts.get(g) ?? 0) >= maxSameRoot)) return;
    }

    kept.push(entry);
    seenExact.add(low);
    seenStem.add(stem);
    if (role !== "series") bumpRoots(word, 1);
  };

  // Add specific content & audience first so compounds beat bare duplicates,
  // then series, domain roots, and optional format tag.
  for (const item of contentCandidates) tryAdd(item);
  for (const item of audienceCandidates) tryAdd(item);
  for (const item of seriesCandidates) tryAdd(item);
  for (const item of domainCandidates) tryAdd(item);
  for (const item of formatCandidates) tryAdd(item);

  // Trim to `max`: drop format first, then tail of content.
  while (kept.length > max) {
    const fmtIdx = kept.findIndex((k) => k.role === "format");
    if (fmtIdx >= 0) {
      kept.splice(fmtIdx, 1);
      continue;
    }
    const lastContentIdx = kept.map((k) => k.role).lastIndexOf("content");
    if (lastContentIdx >= 0) {
      kept.splice(lastContentIdx, 1);
      continue;
    }
    kept.pop();
  }

  const order: Record<TaggedEntry["role"], number> = {
    content: 1,
    audience: 2,
    domain: 3,
    format: 4,
    series: 5,
  };
  kept.sort((a, b) => order[a.role] - order[b.role]);

  return kept.map((item) => `#${item.word}`);
}

function inferSeriesTag(title: string, collectionName?: string): string[] {
  if (collectionName) {
    const clean = normalizeTagWord(collectionName);
    if (clean && !isBlockedWord(clean)) return [clean];
  }
  const match = title.replace(/\s/g, "").match(/^([\u4e00-\u9fff]{2,4})第\d+[天周步次篇]/);
  if (match) {
    const prefix = match[1];
    const candidate = `${prefix}日记`;
    if (!isBlockedWord(candidate)) return [candidate];
  }
  return [];
}

function personaProfileText(persona: CreatorPersona): string {
  return [
    persona.name,
    persona.age ? `${persona.age}岁` : "",
    persona.background,
    persona.stage,
    persona.audience,
    persona.voice,
    ...persona.noteTags,
    ...persona.trustAnchors,
  ].join("\n");
}

/**
 * The model's domain / audience / format words must trace back to the persona or this note,
 * otherwise they are drifting filler (e.g. #职场日常 on a job-seeking note). Deterministic
 * persona domain and audience words are appended as a safe floor.
 */
export function groundModelBuckets(
  parsed: TagBuckets,
  input: { persona: CreatorPersona; corpus: string },
): TagBuckets {
  const profile = personaProfileText(input.persona);
  const grounded = (list: string[] | undefined, text: string) =>
    (list ?? []).filter((raw) => {
      const word = normalizeTagWord(raw);
      return !!word && isContentTagGrounded(word, text);
    });
  const inferred = inferDomainAndAudience(input.persona);
  return {
    content: parsed.content,
    domain: [...grounded(parsed.domain, profile), ...inferred.domain],
    audience: [...grounded(parsed.audience, `${profile}\n${input.corpus}`), ...inferred.audience],
    format: grounded(parsed.format, input.corpus),
    series: parsed.series,
  };
}

function inferDomainAndAudience(persona: CreatorPersona): {
  domain: string[];
  audience: string[];
} {
  const blob = [
    persona.name,
    persona.background,
    persona.stage,
    persona.audience,
    ...persona.noteTags,
  ].join(" ");

  const domain: string[] = [];
  const audience: string[] = [];

  if (persona.contentMix === "job" || /求职|离职|找工作|面试|简历|待业|裸辞/.test(blob)) {
    domain.push("求职", "离职");
    if (persona.age >= 30 || /30\+|30岁|35岁|大龄/.test(blob)) {
      audience.push(`${persona.age >= 35 ? "35" : "30"}岁求职`);
    }
    if (/双非/.test(blob)) audience.push("双非本科");
    else if (/转行/.test(blob)) audience.push("转行求职");
  } else if (persona.contentMix === "career" || /职场|在职|工作方法|打工人|晋升|协作/.test(blob)) {
    domain.push("职场日常", "工作方法");
    audience.push("打工人");
  } else if (/家居|租房|收纳|小户型|软装|卧室|次卧|改造/.test(blob)) {
    domain.push("家居", "小户型收纳");
    if (/租房/.test(blob)) audience.push("租房党");
    else if (/独居/.test(blob)) audience.push("独居生活");
  } else if (/美妆|化妆|底妆|空瓶|护肤|试色|彩妆/.test(blob)) {
    domain.push("美妆", "日常妆");
    const skin = blob.match(/(?:油皮|干皮|混油皮|混干皮|敏感肌|早八党|新手化妆)/)?.[0];
    if (skin) audience.push(skin);
  } else if (/汽车|用车|提车|养车|驾驶|通勤车|新手司机/.test(blob)) {
    domain.push("汽车", "用车日常");
    if (/新手/.test(blob)) audience.push("新手司机");
    else if (/通勤/.test(blob)) audience.push("通勤用车");
  } else {
    // Generic extraction for custom personas (fitness, study, parenting, food, etc.)
    for (const part of [persona.name, persona.background, persona.stage]) {
      for (const token of part.split(/[：:｜|、，,。/\s·]+/)) {
        const w = normalizeTagWord(token.replace(/博主|达人|账号|起号|图文/g, ""));
        if (w && Array.from(w).length <= 6 && !isBlockedWord(w)) domain.push(w);
      }
    }
    for (const token of persona.audience.split(/[：:｜|、，,。/\s·的与和]+/)) {
      const w = normalizeTagWord(token.replace(/^(?:想|在意|喜欢|正在)/, ""));
      if (w && Array.from(w).length >= 2 && Array.from(w).length <= 6 && !isBlockedWord(w)) {
        audience.push(w);
      }
    }
    if (!domain.length) domain.push("生活记录");
  }

  return { domain: domain.slice(0, 3), audience: audience.slice(0, 2) };
}

const CONCRETE_TOPIC_RE =
  /(?:AI\s*Agent|AI产品经理|AI产品|产品经理|作品集|简历修改|改简历|投简历|自我介绍|谈薪|薪资|二面|一面|终面|群面|裸辞|被裁|空窗期|书桌收纳|次卧改造|卧室改造|厨房收纳|衣柜收纳|出租屋改造|软装搭配|油皮底妆|持妆|遮瑕|空瓶记|通勤妆|早八妆|油耗|保养避坑|倒车入库|高速驾驶|独居做饭|周末去哪儿|备考|减脂餐)/gi;

function extractLocalContentWords(title: string, body: string, angle: string): string[] {
  const out: string[] = [];
  const cleanHead = title
    .replace(/^[^｜|]*第\s*\d+\s*[天周步次篇][｜|]/, "")
    .replace(/^第\d+周[^：:｜|]*[：:｜|]/, "");

  const fullText = `${cleanHead}\n${angle}\n${body.slice(0, 800)}`;
  for (const match of fullText.matchAll(CONCRETE_TOPIC_RE)) {
    const w = normalizeTagWord(match[0]);
    if (w) out.push(w);
  }

  const segments = cleanHead
    .split(/[｜|：:，,。！？!?.、\s/]+/)
    .map((s) =>
      s
        .replace(/^(?:终于|居然|原来|其实|今天|这周|本周|最近|我的|把|用|在|给|从|又)/, "")
        .replace(/(?:了|啦|呀|呢|吧|吗|的一天|这件事)$/, "")
        .trim(),
    )
    .filter(Boolean);

  for (const seg of segments) {
    const w = normalizeTagWord(seg);
    if (!w || TITLE_STOP_WORDS.has(w)) continue;
    const len = Array.from(w).length;
    if (len >= 2 && len <= 7) out.push(w);
  }

  return out;
}

/** Deterministic local tag builder following the unified 5-category rule (used before AI or as fallback). */
export function buildLocalNoteTags(input: {
  persona: CreatorPersona;
  post?: Pick<CalendarPost, "format" | "lane" | "pillar">;
  title: string;
  body?: string;
  angle?: string;
  collectionName?: string;
}): string[] {
  const body = input.body ?? "";
  const angle = input.angle ?? "";
  const pinned = sanitizePersonaTags(input.persona.noteTags, { allowVague: false, max: 3 });
  const { domain, audience } = inferDomainAndAudience(input.persona);
  const series = inferSeriesTag(input.title, input.collectionName);
  const content = extractLocalContentWords(input.title, body, angle);

  const rootDomain = normalizeTagWord(pinned[0] ?? domain[0] ?? "");
  const format: string[] = [];
  if (input.post?.format === "tips" && rootDomain && Array.from(rootDomain).length <= 4) {
    format.push(`${rootDomain}干货`);
  }

  return assembleNoteTags({
    buckets: { content, audience, domain, format, series },
    pinned,
    corpus: `${input.title}\n${body}\n${angle}`,
    max: MAX_NOTE_TAGS,
  });
}

/**
 * Clean saved draft tags: normalize `#`, remove exact/stem/substring duplicates,
 * drop internal pillar labels and vague filler (`#真实分享`), preserve up to 10 valid tags,
 * and backfill from local rules if cleaning leaves fewer than 4.
 */
export function cleanSavedNoteTags(
  saved: string[] | undefined,
  fallback?: Parameters<typeof buildLocalNoteTags>[0],
): string[] {
  const words: string[] = [];
  const seenExact = new Set<string>();
  const seenStem = new Set<string>();

  for (const raw of saved ?? []) {
    const word = normalizeTagWord(raw);
    if (!word || isBlockedWord(word, false)) continue;
    const low = word.toLowerCase();
    const stem = word.endsWith("日记") ? `series:${low}` : intentStem(word);
    if (seenExact.has(low) || seenStem.has(stem)) continue;
    if (
      words.some((kept) => {
        const kLow = kept.toLowerCase();
        if (kept.endsWith("日记") || word.endsWith("日记")) return false;
        const shorter = Array.from(kept).length <= Array.from(word).length ? kLow : low;
        const longer = shorter === kLow ? low : kLow;
        if (!longer.includes(shorter)) return false;
        // Allow at most 1 short broad root (e.g. #求职 alongside #30岁求职).
        if (Array.from(shorter).length <= 2) {
          const matches = words.filter(
            (w) => !w.endsWith("日记") && w.toLowerCase().includes(shorter),
          ).length;
          return matches >= 2;
        }
        return true;
      })
    ) {
      continue;
    }
    seenExact.add(low);
    seenStem.add(stem);
    words.push(word);
    if (words.length >= MAX_NOTE_TAGS) break;
  }

  const cleaned = words.map((w) => `#${w}`);
  if (cleaned.length >= 4 || !fallback) return cleaned;

  const fresh = buildLocalNoteTags(fallback);
  for (const tag of fresh) {
    const word = normalizeTagWord(tag);
    const low = word.toLowerCase();
    const stem = word.endsWith("日记") ? `series:${low}` : intentStem(word);
    if (!word || seenExact.has(low) || seenStem.has(stem)) continue;
    seenExact.add(low);
    seenStem.add(stem);
    cleaned.push(`#${word}`);
    if (cleaned.length >= MAX_NOTE_TAGS) break;
  }
  return cleaned;
}

/** Parse raw model text (JSON categorized object, JSON array, or `#tag` list) into `TagBuckets`. */
export function parseModelTagBuckets(raw: string): TagBuckets {
  const trimmed = raw.trim();
  const listOf = (v: unknown): string[] =>
    Array.isArray(v) ? v.map((x) => String(x)) : typeof v === "string" ? v.split(/[\s,，、\n]+/) : [];

  const startObj = trimmed.indexOf("{");
  const endObj = trimmed.lastIndexOf("}");
  if (startObj >= 0 && endObj > startObj) {
    try {
      const obj = JSON.parse(trimmed.slice(startObj, endObj + 1)) as Record<string, unknown>;
      return {
        content: listOf(obj.content ?? obj.内容词),
        audience: listOf(obj.audience ?? obj.人群词),
        domain: listOf(obj.domain ?? obj.领域词),
        format: listOf(obj.format ?? obj.形式词),
        series: listOf(obj.series ?? obj.系列词),
      };
    } catch {
      // Fall through to line/hashtag parsing
    }
  }

  const hashMatches = Array.from(trimmed.matchAll(/[#＃]([^\s#＃，,。、；;！!？?\n]{2,12})/g)).map((m) => m[1]);
  if (hashMatches.length) {
    return { content: hashMatches };
  }

  const lines = trimmed
    .split(/[\r\n,，、\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return { content: lines };
}
