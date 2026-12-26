import { personaDomainText, type CreatorPersona, type PillarId } from "./persona";
import { calendarTitle, phraseWithin } from "./phrase";
import { viralPlaybook } from "./viral-titles";

type PlannedNote = {
  titleHint: string;
  lane?: string;
  pillar: PillarId;
  format: "story" | "tips" | "emotion";
  weekStart: string;
  draft?: { titles?: string[]; titleIndex?: number; body?: string };
  status?: "planned" | "drafted" | "published";
};

function daysBetween(fromIso: string, toIso: string): number {
  const [fy, fm, fd] = fromIso.split("-").map(Number);
  const [ty, tm, td] = toIso.split("-").map(Number);
  const from = Date.UTC(fy, fm - 1, fd);
  const to = Date.UTC(ty, tm - 1, td);
  return Math.round((to - from) / 86400000);
}

export type LaneContext = {
  persona: CreatorPersona;
  week: number;
  weekStart: string;
  origin: string;
  earlier: PlannedNote[];
  earlierInLane: PlannedNote[];
  /** Highest 求职第N天 already written anywhere, including later drafts. */
  diaryFloor?: number;
  /** True when a title repeats a theme already on the calendar. */
  taken?: (title: string) => boolean;
};

export type LaneDef = {
  id: string;
  label: string;
  pillar: PillarId;
  format: "story" | "tips" | "emotion";
  role: string;
  /** From the user's own wording, e.g. 求职日记每10天一篇. */
  cadenceDays?: number | null;
  title: (subject: string, ctx: LaneContext, continued: boolean) => string;
};

export type PersonaPlanner = {
  prompt: string;
  lanes: LaneDef[];
};

function clip(input: string, max: number): string {
  const fitted = phraseWithin(input.trim(), max);
  if (fitted) return fitted;
  return Array.from(input.trim()).slice(0, max).join("");
}

function noteCorpus(note: PlannedNote): string {
  return [note.titleHint, ...(note.draft?.titles ?? []), note.draft?.body || ""]
    .join(" ")
    .replace(/\s/g, "");
}

function lastTitle(ctx: LaneContext): string {
  return ctx.earlierInLane[ctx.earlierInLane.length - 1]?.titleHint || "还没有";
}

/** The note this lane must continue: latest published, otherwise latest draft. */
function latestProgress(notes: PlannedNote[]): PlannedNote | null {
  const real = notes.filter(
    (note) => note.status === "published" || note.status === "drafted",
  );
  return real[real.length - 1] ?? null;
}

/** Lines the user actually wrote. Order is the order later notes consume them. */
export function personaSubjects(persona: CreatorPersona): string[] {
  const raw = [
    ...persona.trustAnchors,
    ...persona.noteTags.map((tag) => tag.replace(/^#/, "")),
    persona.stage,
    persona.background,
    persona.audience,
  ];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const text = item.replace(/\s+/g, " ").trim();
    const key = text.replace(/\s/g, "").slice(0, 10);
    if (key.length < 2 || seen.has(key) || isWritingRule(text) || isColumnCatalog(text)) continue;
    seen.add(key);
    out.push(text);
  }
  return out;
}

function mentioned(note: PlannedNote | string, subject: string): boolean {
  const key = subject.replace(/\s/g, "").slice(0, 8);
  if (key.length < 2) return false;
  const haystack = typeof note === "string" ? note.replace(/\s/g, "") : noteCorpus(note);
  return haystack.includes(key);
}

function takeSubject(
  persona: CreatorPersona,
  earlier: PlannedNote[],
  laneLabel: string,
  laneNotes: PlannedNote[] = [],
): { text: string; continued: boolean } {
  const progressed =
    laneLabel === "求职日记" &&
    (latestProgress(laneNotes) != null || maxDiaryDay(earlier) > 0);
  if (progressed) return { text: "往后", continued: true };
  const brief = columnBrief(persona, laneLabel);
  if (brief) {
    const used = earlier.some((post) => mentioned(post, brief));
    return { text: brief, continued: used };
  }
  const lines = personaSubjects(persona);
  const identity = new Set(
    [persona.stage, persona.background, persona.audience].map((line) => line.replace(/\s+/g, " ").trim()),
  );
  const fresh = lines.filter(
    (line) => !identity.has(line) && !earlier.some((post) => mentioned(post, line)),
  );
  if (fresh[0]) return { text: fresh[0], continued: false };
  const base = lines[earlier.length % Math.max(lines.length, 1)] || persona.stage || persona.name || "这一程";
  return { text: base, continued: true };
}

function personaBlob(persona: CreatorPersona): string {
  return [
    persona.voice,
    persona.stage,
    persona.background,
    persona.audience,
    ...persona.trustAnchors,
    ...persona.noteTags,
  ].join("\n");
}

const COLUMN_LABELS = ["重启笔记", "求职干货", "求职日记", "小日常", "干货", "本周工作", "用车日记"];

function columnHits(text: string): number {
  return COLUMN_LABELS.filter((name) => text.includes(name)).length;
}

function isColumnCatalog(text: string): boolean {
  const hits = columnHits(text);
  if (hits >= 2) return true;
  return hits >= 1 && /不定时|掉落|栏目/.test(text);
}

function isScheduleRule(text: string): boolean {
  return (
    /每\s*\d+\s*天/.test(text) ||
    /每十天|每七天|每周|每两周|每2周/.test(text) ||
    /不定时|掉落|天一?更新|\d+\s*[-~～到至]\s*\d+\s*天/.test(text)
  );
}

function isWritingRule(text: string): boolean {
  return isScheduleRule(text) || /^(不要|别|禁止|必须|少写|只写)/.test(text.trim());
}

function promptSentences(persona: CreatorPersona): string[] {
  return [persona.voice, persona.stage, persona.background, persona.audience]
    .join("\n")
    .split(/[。；\n]/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length >= 2);
}

function stripCadence(sentence: string): string {
  return sentence
    .replace(/每\s*\d+\s*天(?:一篇|一次|更新)?/g, "")
    .replace(/每十天(?:一篇|一次|更新)?/g, "")
    .replace(/每七天(?:一篇|一次|更新)?/g, "")
    .replace(/每两周(?:一篇)?|每\s*2\s*周(?:一篇)?/g, "")
    .replace(/每周(?:一篇|一次|更新)?/g, "");
}

/** What the user said this column should actually be about, after the schedule phrase. */
function columnBrief(persona: CreatorPersona, laneLabel: string): string | null {
  for (const sentence of promptSentences(persona)) {
    if (!sentenceMentionsLane(sentence, laneLabel)) continue;
    const rest = stripCadence(sentence)
      .split(laneLabel)
      .join("")
      .replace(/^[，,：:\s]+|[，,：:\s]+$/g, "")
      .trim();
    if (rest.length >= 4 && !isColumnCatalog(rest)) return rest;
  }
  return null;
}

function standingRules(persona: CreatorPersona, laneLabel: string): string {
  const rules = promptSentences(persona).filter(
    (sentence) =>
      /不要|别写|禁止|必须|少鸡汤|少文学|短句|第一人称|现在时|不能|只写|别编/.test(sentence) &&
      !sentenceMentionsLane(sentence, laneLabel),
  );
  return rules.slice(0, 3).join("；");
}

function sentenceMentionsLane(sentence: string, laneLabel: string): boolean {
  if (sentence.includes(laneLabel)) return true;
  if (
    laneLabel === "求职日记" &&
    sentence.includes("日记") &&
    /求职|天数|第\d+天/.test(sentence)
  ) {
    return true;
  }
  return false;
}

/** Account-wide rhythm, such as「整体保持2-4天一更新」. Column rules like 每10天 stay separate. */
export function overallUpdateDays(
  persona: CreatorPersona,
): { min: number; max: number } | null {
  const sentences = personaBlob(persona)
    .split(/[。；\n]/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
  for (const sentence of sentences) {
    if (!/更新|一篇|一次|频率/.test(sentence)) continue;
    if (/每\s*\d+\s*天/.test(sentence) && !/\d+\s*[-~～到至]\s*\d+\s*天/.test(sentence)) {
      continue;
    }
    const match = /(\d+)\s*[-~～到至]\s*(\d+)\s*天/.exec(sentence);
    if (!match) continue;
    let min = Number(match[1]);
    let max = Number(match[2]);
    if (min > max) [min, max] = [max, min];
    if (min >= 1 && max <= 30) return { min, max };
  }
  return null;
}

/** How many notes fit in a Monday week while every gap, including into next Monday, stays in range. */
export function updateSpacing(range: { min: number; max: number }): {
  count: number;
  step: number;
} {
  const mid = Math.round((range.min + range.max) / 2);
  const steps = [
    ...Array.from({ length: mid - range.min + 1 }, (_, i) => mid - i),
    ...Array.from({ length: range.max - mid }, (_, i) => mid + 1 + i),
  ];
  for (const step of steps) {
    for (let k = 1; k <= 6; k++) {
      const last = k * step;
      if (last >= 7) break;
      const wrap = 7 - last;
      if (wrap >= range.min && wrap <= range.max) {
        return { count: k + 1, step };
      }
    }
  }
  return { count: 2, step: Math.min(range.max, Math.max(range.min, mid)) };
}

/** Read a column cadence the user wrote, such as「求职日记每10天一篇」. */
export function laneCadenceDays(
  persona: CreatorPersona,
  laneLabel: string,
): number | null {
  const sentences = personaBlob(persona)
    .split(/[。；\n]/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
  for (const sentence of sentences) {
    if (!sentenceMentionsLane(sentence, laneLabel)) continue;
    const everyDays = /每\s*(\d+)\s*天/.exec(sentence);
    if (everyDays) {
      const days = Number(everyDays[1]);
      if (days >= 1 && days <= 90) return days;
    }
    if (/每十天/.test(sentence)) return 10;
    if (/每七天/.test(sentence)) return 7;
    if (/每两周|每\s*2\s*周/.test(sentence)) return 14;
    if (/每周/.test(sentence)) return 7;
  }
  return null;
}

/** A job-search day, whether the title says 求职第100天 or 求职100天. */
export function diaryDayInText(text: string): number {
  const re = /求职\s*第?\s*(\d+)\s*天/g;
  let max = 0;
  let matched: RegExpExecArray | null;
  while ((matched = re.exec(text))) {
    max = Math.max(max, Number(matched[1]));
  }
  return max;
}

/** Every 求职第N天 mentioned in the text, in reading order. */
export function diaryDaysInText(text: string): number[] {
  const re = /求职\s*第?\s*(\d+)\s*天/g;
  const days: number[] = [];
  let matched: RegExpExecArray | null;
  while ((matched = re.exec(text))) {
    const day = Number(matched[1]);
    if (day > 0) days.push(day);
  }
  return days;
}

/**
 * The series day this note actually occupies.
 * Title candidates and body text can mention a later day by mistake;
 * those mentions must not push the next installment forward.
 */
export function diaryDayOfNote(note: {
  titleHint?: string;
  draft?: { titles?: string[]; titleIndex?: number; body?: string };
}): number {
  const hint = diaryDayInText(note.titleHint || "");
  if (hint) return hint;
  const titles = note.draft?.titles ?? [];
  const selected = titles[note.draft?.titleIndex ?? 0] || titles[0] || "";
  const fromSelected = diaryDayInText(selected);
  if (fromSelected) return fromSelected;
  return diaryDayInText(note.draft?.body || "");
}

/** Furthest job-search day already occupied by a note in this series. */
export function maxDiaryDay(
  notes: Array<{
    titleHint?: string;
    draft?: { titles?: string[]; titleIndex?: number; body?: string };
  }>,
): number {
  let max = 0;
  for (const note of notes) max = Math.max(max, diaryDayOfNote(note));
  return max;
}

function nextDiaryDay(notes: PlannedNote[], every: number, floor = 0): number {
  const max = Math.max(floor, maxDiaryDay(notes));
  return max ? max + every : every;
}

function userDiaryDay(notes: PlannedNote[]): number {
  return maxDiaryDay(
    notes.filter((note) => note.status === "drafted" || note.status === "published"),
  );
}

/** Story already passed this calendar week, and the next chapter is not planned yet. */
function diaryCatchUp(
  lane: LaneDef,
  earlier: PlannedNote[],
  schedule: { weekStart: string },
): boolean {
  if (lane.id !== "diary" && lane.label !== "求职日记") return false;
  if (!lane.cadenceDays) return false;
  const written = userDiaryDay(earlier);
  if (!written) return false;
  let anchor = "";
  for (const note of earlier) {
    if (maxDiaryDay([note]) >= written && note.weekStart > anchor) anchor = note.weekStart;
  }
  if (!anchor || schedule.weekStart <= anchor) return false;
  return !earlier.some((note) => maxDiaryDay([note]) > written);
}

function markerDay(
  lane: LaneDef,
  earlier: PlannedNote[],
  diaryFloor = 0,
): number | null {
  if (!lane.cadenceDays) return null;
  if (lane.id === "diary" || lane.label === "求职日记") {
    const inLane = earlier.filter(
      (post) =>
        post.lane === lane.label ||
        diaryDayInText(
          `${post.titleHint} ${(post.draft?.titles ?? []).join(" ")} ${post.draft?.body || ""}`,
        ) > 0,
    );
    return nextDiaryDay(inLane, lane.cadenceDays, diaryFloor);
  }
  const count = earlier.filter((post) => post.lane === lane.label).length;
  return (count + 1) * lane.cadenceDays;
}

function jobDay(ctx: LaneContext): number {
  const every = laneCadenceDays(ctx.persona, "求职日记") ?? 7;
  const max = Math.max(
    ctx.diaryFloor ?? 0,
    maxDiaryDay(ctx.earlier),
    maxDiaryDay(ctx.earlierInLane),
  );
  if (max) return max + every;
  return Math.max(7, daysBetween(ctx.origin, ctx.weekStart) + 7);
}

function voiceLine(persona: CreatorPersona): string {
  const parts = persona.voice
    .split(/[。\n]/)
    .map((part) => part.trim())
    .filter((part) => part.length >= 2 && !isScheduleRule(part));
  return parts[0] || "具体、真实";
}

function angleFor(
  lane: LaneDef,
  subject: string,
  ctx: LaneContext,
  continued: boolean,
): string {
  const brief = columnBrief(ctx.persona, lane.label);
  const rules = standingRules(ctx.persona, lane.label);
  const anchor = latestProgress(ctx.earlierInLane);
  const move = brief
    ? `按你写的：「${clip(brief, 48)}」${continued ? "。这一篇只写这段新发生的，不重讲。" : "。"}`
    : subject === "往后"
      ? "这一篇只写上一条日记之后新发生的事，不回到更早的阶段。"
      : continued
        ? `「${clip(subject, 24)}」已经写过，这一篇只写它的下一步，不要重讲。`
        : `这篇用你写的事实：「${clip(subject, 24)}」。`;
  const follow = anchor
    ? `接${anchor.status === "published" ? "已发布" : "已写好"}的「${clip(anchor.titleHint, 18)}」往后写。只写它之后的进展，不要再开一条和它平行的选题。`
    : `接上一篇「${clip(lastTitle(ctx), 18)}」。`;
  return [
    `${lane.label}：${lane.role}`,
    move,
    rules ? `同时遵守：${clip(rules, 80)}。` : `口气照你写的：${clip(voiceLine(ctx.persona), 40)}。`,
    follow,
  ].join("");
}

function routePrompt(
  persona: CreatorPersona,
  routeName: string,
  lanes: LaneDef[],
): string {
  const subjects = personaSubjects(persona);
  return [
    `「${persona.name || routeName}」的起号推荐路线是「${routeName}」。只使用下面这些栏目，不要换成其他人设的栏目。`,
    ...lanes.map((lane, index) => `${index + 1}. ${lane.label}：${lane.role}`),
    `栏目结构是推荐的起号路线，只决定这一栏怎么往下推进。写之前先逐句读用户人设提示词。用户写明的节奏、题材、事实和边界优先，不要用栏目模板盖掉原话。`,
    `读者：${persona.audience || "还没写"}`,
    `阶段：${persona.stage || "还没写"}`,
    `背景：${persona.background || "还没写"}`,
    subjects.length
      ? `当前原话，按顺序取用，已经出现在标题或正文里的跳过：\n${subjects.map((line) => `- ${line}`).join("\n")}`
      : "用户还没写下具体题材。用阶段和背景往下写，不要编一套样板故事。",
    ...lanes
      .filter((lane) => lane.cadenceDays)
      .map(
        (lane) =>
          lane.label === "求职日记"
            ? `节奏：求职日记每${lane.cadenceDays}天一篇。下一篇天数必须晚于已经写过的最远一天，间隔仍是${lane.cadenceDays}天，不要写回更早的天数。`
            : `节奏：${lane.label}每${lane.cadenceDays}天一篇。`,
      ),
    (() => {
      const overall = overallUpdateDays(persona);
      return overall
        ? `整体节奏：每${overall.min}到${overall.max}天发一篇。求职日记仍按自己的天数，其它栏目补在中间，使相邻两篇相差${overall.min}到${overall.max}天。不要排成一周只发一篇，也不要把几篇挤在同一天。`
        : "";
    })(),
  ].join("\n");
}

function makePlanner(
  persona: CreatorPersona,
  routeName: string,
  lanes: LaneDef[],
): PersonaPlanner {
  const withCadence = lanes.map((lane) => ({
    ...lane,
    cadenceDays: laneCadenceDays(persona, lane.label),
  }));
  return { prompt: routePrompt(persona, routeName, withCadence), lanes: withCadence };
}

/** Complete job-search progress lines that fit after 「求职第N天｜」. */
export function diarySubtitles(
  persona: CreatorPersona,
  room: number,
  extras: string[] = [],
  earlier: PlannedNote[] = [],
): string[] {
  const raws = [
    ...extras,
    persona.stage,
    ...persona.trustAnchors,
    ...persona.noteTags.map((tag) => tag.replace(/^#/, "")),
  ];
  const out: string[] = [];
  for (const raw of raws) {
    const text = raw.replace(/\s+/g, " ").trim();
    if (!text || isColumnCatalog(text) || isWritingRule(text) || columnHits(text) > 0) {
      continue;
    }
    const phrase = phraseWithin(text, room);
    if (!phrase || out.includes(phrase)) continue;
    if (isScheduleRule(phrase) || isColumnCatalog(phrase) || columnHits(phrase) > 0) continue;
    if (/求职第?\d+天/.test(phrase)) continue;
    if (earlier.some((post) => mentioned(post, phrase))) continue;
    out.push(phrase);
  }
  return out;
}

export function diaryTitle(prefix: string, persona: CreatorPersona, earlier: PlannedNote[], subject: string): string {
  const room = 20 - Array.from(prefix).length - 1;
  const phrase = diarySubtitles(persona, room, [subject], earlier)[0];
  return phrase ? `${prefix}｜${phrase}` : prefix;
}

function titled(prefix: string, subject: string, suffix = ""): string {
  const room = 20 - Array.from(prefix).length - (suffix ? Array.from(suffix).length : 0) - 1;
  const piece = phraseWithin(subject, room);
  if (!piece) return `${prefix}${suffix}`;
  return `${prefix}｜${piece}${suffix}`;
}

function titleSubject(subject: string): string {
  const stripped = subject.replace(/^(只记这段|只记|记录|写)/, "").trim();
  return stripped.length >= 2 ? stripped : subject;
}

/** Once the persona's own lines are used up, borrow a proven angle for this direction. */
function playbookTitle(ctx: LaneContext, prefix = ""): string | null {
  const angles = viralPlaybook(ctx.persona.presetId)?.angles ?? [];
  const earlier = ctx.earlier?.length ? ctx.earlier : ctx.earlierInLane;
  const start = earlier.length % Math.max(angles.length, 1);
  const ordered = [...angles.slice(start), ...angles.slice(0, start)];
  for (const angle of ordered) {
    const title = calendarTitle(`${prefix}${angle}`);
    if (!title || earlier.some((note) => mentioned(note, angle)) || ctx.taken?.(title)) continue;
    return title;
  }
  return null;
}

function subjectTitle(prefix: string) {
  return (subject: string, ctx: LaneContext, continued: boolean) => {
    if (continued) {
      const borrowed = playbookTitle(ctx, prefix);
      if (borrowed) return borrowed;
    }
    const source = titleSubject(subject);
    const core = calendarTitle(source, prefix ? 12 : 16);
    const head = prefix.replace(/[｜|]$/, "");
    if (!core) return head || "这一篇";
    const title = prefix ? `${prefix}${core}` : core;
    return calendarTitle(title) || head || "这一篇";
  };
}

function resignPlanner(persona: CreatorPersona): PersonaPlanner {
  const lanes: LaneDef[] = [
    {
      id: "restart",
      label: "重启笔记",
      pillar: "restart",
      format: "story",
      role: "起号先让人记住你是谁。每一篇比上一篇更往后，不回头重讲已经写过的那一程。",
      title: subjectTitle(""),
    },
    {
      id: "diary",
      label: "求职日记",
      pillar: "resume",
      format: "story",
      role: "按用户写明的天数间隔更新。下一篇只写这段新发生的事，天数不要改成别的间隔。",
      title: (subject, ctx) => {
        const every = laneCadenceDays(ctx.persona, "求职日记");
        const day = every
          ? nextDiaryDay(ctx.earlier, every, ctx.diaryFloor ?? 0)
          : jobDay(ctx);
        const prefix = `求职第${day}天`;
        const progressed =
          latestProgress(ctx.earlierInLane) != null || maxDiaryDay(ctx.earlier) > 0;
        if (progressed) {
          const title = diaryTitle(prefix, ctx.persona, ctx.earlier, "");
          return title !== prefix ? title : `${prefix}｜这一段的新进展`;
        }
        return diaryTitle(prefix, ctx.persona, ctx.earlier, subject);
      },
    },
    {
      id: "life",
      label: "小日常",
      pillar: "life",
      format: "story",
      role: "用一件新的生活小事把人物写丰满，不重复上一件。",
      title: subjectTitle(""),
    },
    {
      id: "tips",
      label: "干货",
      pillar: "interview",
      format: "tips",
      role: "一篇只给一个还能收藏的求职方法，方法之间不撞。",
      title: subjectTitle(""),
    },
  ];
  return makePlanner(persona, "离职重启", lanes);
}

function careerPlanner(persona: CreatorPersona): PersonaPlanner {
  const lanes: LaneDef[] = [
    {
      id: "week",
      label: "本周工作",
      pillar: "restart",
      format: "story",
      role: "按周记录工作进展，下一周只写新发生的事。",
      title: (subject, ctx, continued) =>
        titled(`工作第${ctx.week}周`, subject, continued ? "新进展" : ""),
    },
    {
      id: "method",
      label: "方法",
      pillar: "resume",
      format: "tips",
      role: "一篇一个还能照做的工作方法。",
      title: subjectTitle(""),
    },
    {
      id: "collab",
      label: "协作",
      pillar: "interview",
      format: "story",
      role: "一次新的协作或反馈，不重复上一场。",
      title: subjectTitle(""),
    },
    {
      id: "edge",
      label: "边界",
      pillar: "life",
      format: "story",
      role: "一件新的工作与生活边界。",
      title: subjectTitle(""),
    },
  ];
  return makePlanner(persona, "在职成长", lanes);
}

function lifePlanner(persona: CreatorPersona): PersonaPlanner {
  const lanes: LaneDef[] = [
    {
      id: "days",
      label: "这周日子",
      pillar: "life",
      format: "story",
      role: "这周一个新的生活场景。",
      title: subjectTitle(""),
    },
    {
      id: "habit",
      label: "习惯",
      pillar: "restart",
      format: "story",
      role: "同一个方向的下一次变化，写新的进展。",
      title: (subject, ctx, continued) =>
        titled(`习惯第${ctx.earlierInLane.length + 1}次`, subject, continued ? "新变化" : ""),
    },
    {
      id: "relation",
      label: "关系",
      pillar: "choice",
      format: "emotion",
      role: "一段新的相处，不重复上一次。",
      title: subjectTitle(""),
    },
    {
      id: "corner",
      label: "角落",
      pillar: "life",
      format: "story",
      role: "一个还没写过的具体角落或物件。",
      title: subjectTitle(""),
    },
  ];
  return makePlanner(persona, "生活记录", lanes);
}

function homePlanner(persona: CreatorPersona): PersonaPlanner {
  const lanes: LaneDef[] = [
    {
      id: "build",
      label: "改造进度",
      pillar: "restart",
      format: "story",
      role: "改造按步骤往后，下一步不重讲上一步。",
      title: (subject, ctx, continued) =>
        titled(`改造第${ctx.earlierInLane.length + 1}步`, subject, continued ? "下一步" : ""),
    },
    {
      id: "method",
      label: "收纳方法",
      pillar: "resume",
      format: "tips",
      role: "一篇一个还能照做的做法。",
      title: subjectTitle(""),
    },
    {
      id: "live",
      label: "入住日常",
      pillar: "life",
      format: "story",
      role: "住进去之后的一个新变化。",
      title: subjectTitle(""),
    },
    {
      id: "pit",
      label: "避坑",
      pillar: "choice",
      format: "tips",
      role: "一篇只写一个具体的坑。",
      title: subjectTitle(""),
    },
  ];
  return makePlanner(persona, "家居起号", lanes);
}

function beautyPlanner(persona: CreatorPersona): PersonaPlanner {
  const lanes: LaneDef[] = [
    {
      id: "swatch",
      label: "试色记录",
      pillar: "life",
      format: "story",
      role: "每一次试色都是新的上脸结果。",
      title: (subject, ctx, continued) =>
        titled(`试色第${ctx.earlierInLane.length + 1}次`, subject, continued ? "新结果" : ""),
    },
    {
      id: "steps",
      label: "步骤",
      pillar: "resume",
      format: "tips",
      role: "一篇只教一个做法。",
      title: subjectTitle(""),
    },
    {
      id: "empty",
      label: "空瓶",
      pillar: "choice",
      format: "story",
      role: "用完之后的一个新结论。",
      title: subjectTitle(""),
    },
    {
      id: "pit",
      label: "避雷",
      pillar: "rejection",
      format: "tips",
      role: "一篇一个具体翻车。",
      title: subjectTitle(""),
    },
  ];
  return makePlanner(persona, "美妆起号", lanes);
}

function autoPlanner(persona: CreatorPersona): PersonaPlanner {
  const lanes: LaneDef[] = [
    {
      id: "drive",
      label: "用车日记",
      pillar: "life",
      format: "story",
      role: "按周写新的里程和路况。",
      title: (subject, ctx, continued) =>
        titled(`用车第${ctx.week}周`, subject, continued ? "新路况" : ""),
    },
    {
      id: "care",
      label: "保养方法",
      pillar: "resume",
      format: "tips",
      role: "一篇一个保养做法。",
      title: subjectTitle(""),
    },
    {
      id: "road",
      label: "路上",
      pillar: "restart",
      format: "story",
      role: "一次新的开车场景。",
      title: subjectTitle(""),
    },
    {
      id: "cost",
      label: "花费",
      pillar: "choice",
      format: "tips",
      role: "一笔新的用车账。",
      title: subjectTitle(""),
    },
  ];
  return makePlanner(persona, "用车起号", lanes);
}

function plannerForCustom(persona: CreatorPersona): PersonaPlanner {
  const text = personaDomainText(persona);
  if (persona.contentMix === "job" || /求职|离职|面试|简历|找工作/.test(text)) {
    return resignPlanner(persona);
  }
  if (persona.contentMix === "career" || /职场|晋升|在职/.test(text)) {
    return careerPlanner(persona);
  }
  if (/家居|收纳|装修|软装|租房/.test(text)) return homePlanner(persona);
  if (/美妆|护肤|口红|底妆/.test(text)) return beautyPlanner(persona);
  if (/汽车|用车|油耗|驾驶/.test(text)) return autoPlanner(persona);
  return lifePlanner(persona);
}

export function plannerFor(persona: CreatorPersona): PersonaPlanner {
  switch (persona.presetId) {
    case "resign":
      return resignPlanner(persona);
    case "career-daily":
      return careerPlanner(persona);
    case "home":
      return homePlanner(persona);
    case "beauty":
      return beautyPlanner(persona);
    case "auto":
      return autoPlanner(persona);
    case "life-journal":
      return lifePlanner(persona);
    default:
      return plannerForCustom(persona);
  }
}

export function laneOfPost(post: PlannedNote, planner: PersonaPlanner): string {
  if (post.lane && planner.lanes.some((lane) => lane.label === post.lane)) {
    return post.lane;
  }
  const written = `${post.titleHint} ${(post.draft?.titles ?? []).join(" ")} ${post.draft?.body || ""}`;
  if (diaryDayInText(written) > 0) return "求职日记";
  if (/^工作第\d+周/.test(post.titleHint)) return "本周工作";
  if (/^用车第\d+周/.test(post.titleHint)) return "用车日记";
  if (/^改造第\d+步/.test(post.titleHint)) return "改造进度";
  if (/^习惯第\d+次/.test(post.titleHint)) return "习惯";
  if (/^试色第\d+次/.test(post.titleHint)) return "试色记录";
  const byPillar = planner.lanes.find((lane) => lane.pillar === post.pillar);
  if (post.format === "tips") {
    const tips = planner.lanes.find((lane) => lane.format === "tips");
    if (tips) return tips.label;
  }
  return byPillar?.label || planner.lanes[0].label;
}

function leastFilled(planner: PersonaPlanner, earlier: PlannedNote[], pool: LaneDef[]): LaneDef {
  const counts = pool.map(
    (lane) => earlier.filter((post) => laneOfPost(post, planner) === lane.label).length,
  );
  let best = 0;
  for (let i = 1; i < counts.length; i++) {
    if (counts[i] < counts[best]) best = i;
  }
  return pool[best];
}

export function nextLane(
  planner: PersonaPlanner,
  earlier: PlannedNote[],
  schedule?: { origin: string; weekStart: string; diaryFloor?: number },
): LaneDef {
  if (schedule) {
    const weekEnd = daysBetween(schedule.origin, schedule.weekStart) + 7;
    const due = planner.lanes
      .map((lane) => ({
        lane,
        day: markerDay(lane, earlier, schedule.diaryFloor ?? 0),
      }))
      .filter(
        (item): item is { lane: LaneDef; day: number } =>
          item.day != null &&
          (item.day <= weekEnd || diaryCatchUp(item.lane, earlier, schedule)),
      )
      .sort((a, b) => a.day - b.day);
    if (due.length) return due[0].lane;
    const flexible = planner.lanes.filter((lane) => !lane.cadenceDays);
    if (flexible.length) return leastFilled(planner, earlier, flexible);
  }
  return leastFilled(planner, earlier, planner.lanes);
}

/** Titles follow the persona's storyline only; inspirations are offered later in the editor. */
export function topicForLane(
  lane: LaneDef,
  ctx: LaneContext,
): { title: string; angle: string } {
  const earlier = ctx.earlier?.length ? ctx.earlier : ctx.earlierInLane;
  const subject = takeSubject(ctx.persona, earlier, lane.label, ctx.earlierInLane);
  let title = lane.title(subject.text, ctx, subject.continued);
  const taken = ctx.taken;
  if (taken?.(title)) {
    const others = personaSubjects(ctx.persona).filter((line) => line !== subject.text);
    const options = [
      lane.title(subject.text, ctx, true),
      ...others.flatMap((line) => [lane.title(line, ctx, false), lane.title(line, ctx, true)]),
    ];
    title =
      options.find((option) => !taken(option)) ??
      playbookTitle(ctx) ??
      `${lane.label}第${ctx.earlierInLane.length + 1}篇`;
  }
  return { title, angle: angleFor(lane, subject.text, ctx, subject.continued) };
}

export function calendarOrigin(posts: PlannedNote[], weekStart: string): string {
  const dates = posts.map((post) => post.weekStart).filter(Boolean);
  dates.push(weekStart);
  return dates.sort()[0] || weekStart;
}
