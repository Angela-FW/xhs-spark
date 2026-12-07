import { isDiarySeriesPost } from "@/lib/collection-series";
import type { CreatorPersona } from "@/lib/persona";
import type { CalendarPost } from "@/lib/year-calendar";

/** Numbers on the shared 求职日记 cover. Empty fields render as —. */
export type DiaryCoverFacts = {
  day: string;
  talk: string;
  resumes: string;
  newInterviews: string;
  met: string;
  /** Compact note such as 挂9过8未知2, drawn after the 已面 pill. */
  metNote: string;
  footer: string;
};

const FONT =
  '"PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "Microsoft YaHei", sans-serif';

function normalizeDigits(text: string): string {
  return text.replace(/[０-９]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 0xff10 + 0x30),
  );
}

function compact(text: string): string {
  return normalizeDigits(text).replace(/\s+/g, "");
}

function dayIn(text: string): string {
  return compact(text).match(/(?:求职|投递)第?(\d+)天/)?.[1] || "";
}

/** Last labeled number wins, so a prompt line overrides an earlier mention. */
function labeledNumber(text: string, label: string): string {
  const source = normalizeDigits(text);
  const re = new RegExp(`${label}\\s*[:：]\\s*(\\d+)`);
  let found = "";
  for (const line of source.split(/\n/)) {
    const matched = line.match(re);
    if (matched?.[1]) found = matched[1];
  }
  if (found) return found;
  return source.match(new RegExp(`${label}\\s*[:：]?\\s*(\\d+)`))?.[1] || "";
}

function metIn(text: string): { met: string; note: string } {
  const source = normalizeDigits(text);
  let met = "";
  let note = "";
  for (const line of source.split(/\n/)) {
    const detailed = line.match(
      /已面\s*[:：]\s*(\d+)\s*[（(]\s*([^）)]*?)\s*[）)]/,
    );
    if (detailed) {
      met = detailed[1];
      note = detailed[2].replace(/\s/g, "");
      continue;
    }
    const plain = line.match(/已面\s*[:：]\s*(\d+)/);
    if (plain?.[1]) {
      met = plain[1];
      note = "";
    }
  }
  if (met) return { met, note };
  return { met: labeledNumber(source, "已面"), note: "" };
}

function unemployedDay(text: string): string {
  return normalizeDigits(text).match(/失业第\s*(\d+)\s*天/)?.[1] || "";
}

/** 「小字改成：38岁产品经理求职日记」replaces the computed footer. */
function explicitFooter(text: string): string {
  let found = "";
  for (const raw of text.split(/\n/)) {
    const matched = raw
      .trim()
      .match(/^(?:小字|落款|底部)(?:改成|改为|换成|写成)?\s*[:：]\s*(.+)$/);
    if (matched?.[1]?.trim()) found = normalizeDigits(matched[1].trim());
  }
  return found;
}

/** Prompt lines such as 「沟通：1681」are the diary cover's own numbers. */
export function coverPromptHasDiaryStats(prompt: string): boolean {
  const text = normalizeDigits(prompt);
  return /(?:^|\n)\s*(?:沟通|交换简历|面试新增|新增面邀|已面)\s*[:：]\s*\d/.test(
    text,
  );
}

function fill(base: DiaryCoverFacts, text: string): DiaryCoverFacts {
  if (!text.trim()) return base;
  const met = metIn(text);
  const next = { ...base };
  const day = dayIn(text);
  const talk = labeledNumber(text, "沟通");
  const resumes = labeledNumber(text, "交换简历");
  const added =
    labeledNumber(text, "面试新增") || text.match(/新增面邀\s*(\d+)/)?.[1] || "";
  if (day) next.day = day;
  if (talk) next.talk = talk;
  if (resumes) next.resumes = resumes;
  if (added) next.newInterviews = added;
  if (met.met) next.met = met.met;
  if (met.note) next.metNote = met.note;
  return next;
}

function footerLine(
  persona: Pick<CreatorPersona, "age" | "name" | "background" | "stage" | "audience">,
  blob: string,
  unemployed: string,
): string {
  const ageFromText = blob.match(/(\d{2})\s*岁/)?.[1] || "";
  const age = persona.age > 0 ? String(persona.age) : ageFromText;
  const identity = `${persona.name} ${persona.background} ${persona.stage} ${persona.audience} ${blob}`;
  const role = /产品经理/.test(identity) ? "产品经理" : /产品/.test(identity) ? "产品" : "";
  const left = `${age ? `${age}岁` : ""}${role}求职日记`;
  return unemployed ? `${left} | 失业第${unemployed}天` : left;
}

function isBefore(post: CalendarPost, other: CalendarPost): boolean {
  return (
    other.week < post.week ||
    (other.week === post.week && other.indexInWeek < post.indexInWeek)
  );
}

/** Same layout every time. Numbers come from this note, then earlier diaries. */
export function collectDiaryCoverFacts(input: {
  post: CalendarPost;
  posts: CalendarPost[];
  persona: Pick<CreatorPersona, "age" | "name" | "background" | "stage" | "audience">;
  title: string;
  body: string;
  extra?: string;
  coverPrompt?: string;
}): DiaryCoverFacts {
  const seriesId = input.post.collectionId;
  const earlier = input.posts
    .filter((item) => {
      if (item.id === input.post.id || !isBefore(input.post, item)) return false;
      if (seriesId) return item.collectionId === seriesId;
      return isDiarySeriesPost(item);
    })
    .sort((a, b) => a.week - b.week || a.indexInWeek - b.indexInWeek);

  let facts: DiaryCoverFacts = {
    day: "",
    talk: "",
    resumes: "",
    newInterviews: "",
    met: "",
    metNote: "",
    footer: "",
  };
  for (const item of earlier) {
    facts = fill(facts, `${item.titleHint}\n${item.draft?.body || ""}`);
  }
  const prompt = input.coverPrompt || "";
  let jobless = "";
  for (const text of [input.body, input.extra || ""]) {
    facts = fill(facts, text);
    jobless = unemployedDay(text) || jobless;
  }
  jobless = unemployedDay(prompt) || jobless;
  facts.day = dayIn(input.title) || facts.day;
  const blob = [input.title, input.body, input.extra || "", prompt].join("\n");
  facts.footer = footerLine(input.persona, blob, jobless);
  // The prompt is the last word: numbers, day, and 小字 replace the note.
  if (prompt.trim()) {
    facts = fill(facts, prompt);
    const promptedDay = dayIn(prompt);
    if (promptedDay) facts.day = promptedDay;
    const footer = explicitFooter(prompt);
    if (footer) facts.footer = footer;
  }
  return facts;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawPill(
  ctx: CanvasRenderingContext2D,
  x: number,
  midY: number,
  value: string,
  fontSize: number,
): number {
  const text = value || "—";
  ctx.font = `800 ${fontSize}px ${FONT}`;
  const padX = Math.round(fontSize * 0.34);
  const width = Math.max(
    Math.ceil(ctx.measureText(text).width + padX * 2),
    Math.round(fontSize * 1.7),
  );
  const height = Math.round(fontSize * 1.28);
  const y = midY - height / 2;
  roundRect(ctx, x, y, width, height, Math.round(height * 0.28));
  ctx.fillStyle = "#C6F06A";
  ctx.fill();
  ctx.fillStyle = "#1A1A1A";
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  ctx.fillText(text, x + width / 2, midY + fontSize * 0.04);
  ctx.textAlign = "left";
  return width;
}

/**
 * The 求职日记 series cover: lavender field, quotation mark, green number pills.
 * Every installment uses this frame; only the figures change.
 */
export async function composeDiarySeriesCover(
  facts: DiaryCoverFacts,
  options?: { width?: number; height?: number },
): Promise<{ url: string; blob: Blob }> {
  const width = options?.width ?? 1080;
  const height = options?.height ?? 1440;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法创建画布");

  ctx.fillStyle = "#F3EAF8";
  ctx.fillRect(0, 0, width, height);

  const ink = "#5C2D86";
  const pad = 92;
  ctx.fillStyle = "#9A56C6";
  ctx.font = `900 200px ${FONT}`;
  ctx.textBaseline = "top";
  ctx.fillText("“", pad - 8, 56);
  ctx.fillText("“", pad - 4, 58);

  const rows: { label: string; value: string; suffix: string }[] = [
    { label: "投递第", value: facts.day, suffix: "天" },
    { label: "沟通：", value: facts.talk, suffix: "" },
    { label: "交换简历：", value: facts.resumes, suffix: "" },
    { label: "面试新增：", value: facts.newInterviews, suffix: "" },
    {
      label: "已面：",
      value: facts.met,
      suffix: facts.metNote ? `（${facts.metNote}）` : "",
    },
  ];

  const labelSize = 72;
  const pillSize = 64;
  const rowH = 118;
  let y = 340;
  ctx.textAlign = "left";
  for (const row of rows) {
    ctx.font = `700 ${labelSize}px ${FONT}`;
    ctx.fillStyle = ink;
    ctx.textBaseline = "middle";
    ctx.fillText(row.label, pad, y);
    const labelW = ctx.measureText(row.label).width;
    const pillW = drawPill(ctx, pad + labelW + 18, y, row.value, pillSize);
    if (row.suffix) {
      ctx.font = `700 ${row.label === "投递第" ? labelSize : 48}px ${FONT}`;
      ctx.fillStyle = ink;
      ctx.textBaseline = "middle";
      ctx.fillText(row.suffix, pad + labelW + 18 + pillW + 16, y);
    }
    y += rowH;
  }

  ctx.fillStyle = ink;
  ctx.font = `700 36px ${FONT}`;
  ctx.textBaseline = "alphabetic";
  ctx.fillText(facts.footer || "求职日记", pad, height - 168);

  roundRect(ctx, width - 168, height - 132, 76, 16, 8);
  ctx.fillStyle = "#7B45A8";
  ctx.fill();

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", 0.92),
  );
  if (!blob) throw new Error("封面合成失败");
  return { url: URL.createObjectURL(blob), blob };
}
