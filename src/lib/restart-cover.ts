import { isDiarySeriesPost } from "@/lib/collection-series";
import { coverPromptHasDiaryStats } from "@/lib/diary-cover";
import type { CreatorPersona } from "@/lib/persona";

/**
 * quiethope「重启笔记」封面。
 * 底图是这一系列的固定插画；每一篇只改天数、两行标题、清单、旁白和落款。
 */
export const RESTART_SERIES_PLATE = "/covers/quiethope-restart-plate.jpg";

export type RestartCoverFacts = {
  /** 重启第几天。空则只写「重启」。 */
  day: string;
  /** 紫色下划线第一行，例如 用WorkBuddy。 */
  kicker: string;
  /** 紫色下划线第二行，例如 重建生活秩序。 */
  headline: string;
  checks: string[];
  aside: string;
  footer: string;
};

const FONT =
  '"PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "Microsoft YaHei", sans-serif';

const INK = "#1C1C1C";
const PURPLE = "#7C5CBF";
const ASIDE = "#6B4C9A";
const LIME = "#D5F59B";
const BANNER = "#C6E98A";
const WASH = "#F4F7F2";

type CoverSlot = {
  day: string;
  kicker: string;
  headline: string;
  checks: string[];
  aside: string;
};

export function isRestartSeriesPost(
  post: { lane?: string; titleHint?: string },
  collectionName = "",
): boolean {
  if (isDiarySeriesPost(post as Parameters<typeof isDiarySeriesPost>[0])) return false;
  const title = (post.titleHint || "").replace(/\s/g, "");
  if (/^求职第?\d+天/.test(title)) return false;
  if (post.lane === "重启笔记") return true;
  const name = collectionName.replace(/\s/g, "");
  if (/重启笔记|离职重启|重启系列/.test(name) && !/求职/.test(name)) return true;
  return /重启第?\d+天/.test(title);
}

function asciiDigits(text: string): string {
  return text
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xff10 + 0x30))
    .replace(/\s/g, "");
}

export function coverSeriesKind(
  post: {
    lane?: string;
    titleHint?: string;
    draft?: { titles?: string[]; body?: string };
  },
  title: string,
  collectionName = "",
  coverPrompt = "",
): "diary" | "restart" | "free" {
  if (coverPromptHasDiaryStats(coverPrompt)) return "diary";
  const collection = collectionName.replace(/\s/g, "");
  const titles = [title, post.titleHint || "", ...(post.draft?.titles ?? [])].map(
    asciiDigits,
  );
  const diaryTitle = /(?:求职|投递)第?\d+天/;
  if (
    post.lane === "求职日记" ||
    /求职日记/.test(collection) ||
    titles.some((text) => diaryTitle.test(text))
  ) {
    return "diary";
  }
  if (
    isRestartSeriesPost(
      { lane: post.lane, titleHint: title || post.titleHint },
      collectionName,
    )
  ) {
    return "restart";
  }
  if (diaryTitle.test(asciiDigits(post.draft?.body || ""))) return "diary";
  return "free";
}

function chars(value: string): string[] {
  return Array.from(value.replace(/\s+/g, "").trim());
}

function clipChars(value: string, max: number): string {
  return chars(value).slice(0, max).join("");
}

function dayIn(text: string): string {
  const compact = text.replace(/\s+/g, "");
  return (
    compact.match(/(?:重启|离职)第?(\d+)天/)?.[1] ||
    compact.match(/(?:^|\n)第?(\d+)天(?:$|\n)/)?.[1] ||
    ""
  );
}

function field(text: string, label: string): string {
  const matched = text.match(new RegExp(`${label}\\s*[:：]\\s*([^\\n]+)`));
  return matched?.[1]?.trim() || "";
}

function isSceneNote(line: string): boolean {
  return /插画|画面|风格|光线|配色|不要|底图|版式/.test(line);
}

function listFromLine(line: string): string[] {
  const normalized = line.replace(/^[清单]\s*[:：]\s*/, "");
  if (!/[、,，/／|]/.test(normalized)) return [];
  const items = normalized
    .split(/[、,，/／|]/)
    .map((item) => clipChars(item.replace(/^[✓✔☑\d.、)\s]+/, ""), 6))
    .filter((item) => item.length >= 2);
  return items.length >= 3 ? items.slice(0, 4) : [];
}

function listFromBody(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/\n/)) {
    const line = raw.trim();
    const marked = line.match(/^(?:[-*•·]|\d+[.、)]|[✓✔☑])\s*(.{2,16})$/);
    if (!marked) continue;
    const item = clipChars(marked[1].replace(/[。！？~～]$/g, ""), 6);
    if (item.length >= 2 && !out.includes(item)) out.push(item);
    if (out.length >= 4) break;
  }
  return out;
}

function splitHook(rest: string): [string, string] {
  const text = rest.replace(/[「」“”"']/g, "").replace(/^[｜|:：]+/, "").trim();
  if (!text) return ["", ""];
  const parts = text
    .split(/[，,、。！？|｜]/)
    .map((item) => item.trim())
    .filter(Boolean);
  if (parts.length >= 2) {
    return [clipChars(parts[0], 14), clipChars(parts[1], 10)];
  }
  const led = text.match(/^(用[A-Za-z0-9\u3400-\u9fff]{1,16}?)([\u3400-\u9fff].{1,})$/);
  if (led) return [clipChars(led[1], 14), clipChars(led[2], 10)];
  const all = chars(text);
  if (all.length <= 8) return [all.join(""), ""];
  const mid = Math.ceil(all.length / 2);
  return [all.slice(0, mid).join(""), all.slice(mid, mid + 10).join("")];
}

function parseCopy(text: string): CoverSlot {
  const slot: CoverSlot = { day: "", kicker: "", headline: "", checks: [], aside: "" };
  if (!text.trim()) return slot;
  const labeledDay = field(text, "天数").match(/(\d+)/)?.[1] || "";
  const labeledChecks = listFromLine(field(text, "清单"));
  slot.day = labeledDay || dayIn(text);
  slot.kicker = clipChars(field(text, "上句"), 14);
  slot.headline = clipChars(field(text, "下句"), 10);
  slot.checks = labeledChecks;
  slot.aside = clipChars(field(text, "旁白").replace(/[~～]+$/g, ""), 18);
  if (/[~～]/.test(field(text, "旁白"))) slot.aside = `${slot.aside}~`;

  const lines = text
    .split(/\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^(天数|上句|下句|清单|旁白)\s*[:：]/.test(line) && !isSceneNote(line));

  for (const line of lines) {
    const compact = line.replace(/\s+/g, "");
    const onlyDay = compact.match(/^(?:重启|离职)?第?(\d+)天[~～]?$/);
    if (onlyDay) {
      if (!slot.day) slot.day = onlyDay[1];
      continue;
    }
    const items = listFromLine(line);
    if (items.length >= 3) {
      if (!slot.checks.length) slot.checks = items;
      continue;
    }
    if (!slot.kicker) {
      slot.kicker = clipChars(line, 14);
      continue;
    }
    if (!slot.headline) {
      slot.headline = clipChars(line, 10);
      continue;
    }
    if (!slot.aside) slot.aside = clipChars(line, 18);
  }
  return slot;
}

function prefer(primary: string, fallback: string): string {
  return primary.trim() || fallback.trim();
}

function footerLine(
  persona: Pick<CreatorPersona, "age" | "name" | "background" | "stage">,
  blob: string,
): string {
  const ageFromText = blob.match(/(\d{2})\s*岁/)?.[1] || "";
  const age = persona.age > 0 ? `${persona.age}岁` : ageFromText ? `${ageFromText}岁` : "";
  const identity = `${persona.name} ${persona.background} ${persona.stage} ${blob}`;
  let role = "";
  if (/产品经理/.test(identity)) role = "产品经理";
  else if (/产品/.test(identity)) role = "产品";
  else {
    const background = persona.background.replace(/\s/g, "");
    if (background && background.length <= 8 && !/双非|本科|学历|离职|求职/.test(background)) {
      role = background;
    }
  }
  return `${age}${role}重启笔记`;
}

function asideLines(text: string): [string, string] {
  const raw = text.replace(/\s+/g, "").trim();
  const tilde = /[~～]$/.test(raw);
  const core = raw.replace(/[~～]+$/g, "");
  if (!core) return ["从这里开始~", ""];
  const at = core.indexOf("从");
  if (at >= 4 && at <= 10) {
    return [core.slice(0, at), `${core.slice(at)}${tilde ? "~" : ""}`];
  }
  const all = chars(core);
  if (all.length <= 8) return [tilde ? `${core}~` : core, ""];
  const mid = Math.min(8, Math.ceil(all.length / 2));
  return [all.slice(0, mid).join(""), `${all.slice(mid).join("")}${tilde ? "~" : ""}`];
}

function firstSentence(body: string): string {
  const line = body
    .split(/\n/)
    .map((item) => item.trim())
    .find((item) => item && !/^[-*•·✓✔☑\d]/.test(item));
  if (!line) return "";
  return (line.split(/[。！？]/)[0] || line).trim();
}

/** Words on the shared 重启笔记 cover. Prompt lines override the note. */
export function collectRestartCoverFacts(input: {
  persona: Pick<CreatorPersona, "age" | "name" | "background" | "stage">;
  title: string;
  body: string;
  extra?: string;
  coverPrompt?: string;
}): RestartCoverFacts {
  const fromPrompt = parseCopy(`${input.coverPrompt || ""}\n${input.extra || ""}`);
  const fromTitle = splitHook(
    input.title.replace(/(?:重启|离职)?第?\d+天/g, "").replace(/\s+/g, ""),
  );
  const checks = fromPrompt.checks.length > 0 ? fromPrompt.checks : listFromBody(input.body);
  const blob = [input.title, input.body, input.extra || "", input.coverPrompt || ""].join("\n");
  const aside = prefer(fromPrompt.aside, firstSentence(input.body));
  const asideCore = clipChars(aside.replace(/[~～]+$/g, ""), 16);
  return {
    day: prefer(fromPrompt.day, prefer(dayIn(input.title), dayIn(input.body))),
    kicker: prefer(fromPrompt.kicker, fromTitle[0]) || "重新开始",
    headline: prefer(fromPrompt.headline, fromTitle[1]) || "把日子排回去",
    checks: (checks.length ? checks : ["记下今天", "排好一件事", "专注一件", "留给生活"]).slice(0, 4),
    aside: asideCore ? `${asideCore}${/[~～]/.test(aside) ? "~" : ""}` : "从这里开始~",
    footer: footerLine(input.persona, blob),
  };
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

function fitFont(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  size: number,
  weight = 700,
): number {
  let next = size;
  do {
    ctx.font = `${weight} ${next}px ${FONT}`;
    if (ctx.measureText(text).width <= maxWidth || next <= 28) return next;
    next -= 2;
  } while (next > 28);
  return next;
}

function brushUnderline(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  weight: number,
) {
  ctx.save();
  ctx.strokeStyle = "rgba(186, 160, 232, 0.95)";
  ctx.lineWidth = weight;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.quadraticCurveTo(x + width * 0.55, y + weight * 0.55, x + width, y - weight * 0.15);
  ctx.stroke();
  ctx.restore();
}

function drawHeart(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
) {
  ctx.save();
  ctx.fillStyle = "#E39AD4";
  ctx.beginPath();
  const top = y - size * 0.35;
  ctx.moveTo(x, y + size * 0.35);
  ctx.bezierCurveTo(x - size, y - size * 0.15, x - size * 0.35, top - size * 0.2, x, top + size * 0.15);
  ctx.bezierCurveTo(x + size * 0.35, top - size * 0.2, x + size, y - size * 0.15, x, y + size * 0.35);
  ctx.fill();
  ctx.restore();
}

function drawChecklist(
  ctx: CanvasRenderingContext2D,
  facts: RestartCoverFacts,
  width: number,
  height: number,
) {
  const x = width * 0.045;
  const y = height * 0.405;
  const w = width * 0.3;
  const rowH = height * 0.048;
  const h = rowH * facts.checks.length + height * 0.09;
  ctx.save();
  ctx.shadowColor = "rgba(90, 70, 40, 0.16)";
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 8;
  roundRect(ctx, x, y, w, h, 18);
  ctx.fillStyle = "#FFFEFB";
  ctx.fill();
  ctx.restore();

  facts.checks.forEach((item, index) => {
    const cy = y + height * 0.04 + rowH * index + rowH * 0.45;
    const box = Math.round(width * 0.028);
    const bx = x + width * 0.03;
    roundRect(ctx, bx, cy - box / 2, box, box, 6);
    ctx.fillStyle = "#8D74E6";
    ctx.fill();
    ctx.strokeStyle = "#FFFFFF";
    ctx.lineWidth = 2.4;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(bx + box * 0.22, cy);
    ctx.lineTo(bx + box * 0.42, cy + box * 0.22);
    ctx.lineTo(bx + box * 0.78, cy - box * 0.22);
    ctx.stroke();
    ctx.fillStyle = INK;
    ctx.font = `600 ${Math.round(width * 0.028)}px ${FONT}`;
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    ctx.fillText(item, bx + box + width * 0.018, cy + 1);
  });

  const smileY = y + h - height * 0.032;
  ctx.strokeStyle = PURPLE;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.arc(x + width * 0.055, smileY, width * 0.012, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.stroke();
  ctx.fillStyle = PURPLE;
  ctx.beginPath();
  ctx.arc(x + width * 0.048, smileY - width * 0.004, 1.6, 0, Math.PI * 2);
  ctx.arc(x + width * 0.064, smileY - width * 0.004, 1.6, 0, Math.PI * 2);
  ctx.fill();
}

function drawSun(ctx: CanvasRenderingContext2D, cx: number, cy: number, radius: number) {
  ctx.save();
  ctx.strokeStyle = "#C6E36A";
  ctx.fillStyle = "#F3F8D4";
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  for (let i = 0; i < 10; i++) {
    const angle = (i / 10) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * (radius + 8), cy + Math.sin(angle) * (radius + 8));
    ctx.lineTo(cx + Math.cos(angle) * (radius + 26), cy + Math.sin(angle) * (radius + 26));
    ctx.stroke();
  }
  ctx.restore();
}

function drawAside(
  ctx: CanvasRenderingContext2D,
  aside: string,
  width: number,
  height: number,
) {
  const [first, second] = asideLines(aside);
  const x = width * 0.58;
  const y = height * 0.378;
  const boxW = width * 0.4;
  const boxH = height * 0.1;
  roundRect(ctx, x, y, boxW, boxH, 18);
  ctx.fillStyle = "#F7F8F4";
  ctx.fill();

  const size = Math.round(width * 0.034);
  ctx.save();
  ctx.translate(x + width * 0.04, y + boxH * 0.22);
  ctx.rotate(-0.05);
  ctx.font = `600 ${size}px ${FONT}`;
  ctx.fillStyle = ASIDE;
  ctx.textBaseline = "top";
  ctx.textAlign = "left";
  ctx.fillText(first, 0, 0);
  if (second) ctx.fillText(second, 0, size * 1.2);
  const textW = Math.max(ctx.measureText(first).width, second ? ctx.measureText(second).width : 0);
  drawHeart(ctx, textW + 16, second ? size * 2.15 : size * 0.9, size * 0.5);
  ctx.restore();
}

function drawBanner(
  ctx: CanvasRenderingContext2D,
  footer: string,
  width: number,
  height: number,
) {
  const size = Math.round(width * 0.04);
  ctx.font = `700 ${size}px ${FONT}`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  const textW = ctx.measureText(footer).width;
  const bannerH = Math.round(height * 0.058);
  const bannerW = Math.max(textW + width * 0.18, width * 0.78);
  const x = (width - bannerW) / 2;
  const y = height * 0.908;
  roundRect(ctx, x, y, bannerW, bannerH, bannerH / 2);
  ctx.fillStyle = BANNER;
  ctx.fill();

  const leaf = (cx: number, cy: number, rot: number) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    ctx.fillStyle = "#6FAF3A";
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(width * 0.018, -width * 0.012, width * 0.034, 0);
    ctx.quadraticCurveTo(width * 0.018, width * 0.012, 0, 0);
    ctx.fill();
    ctx.restore();
  };
  leaf(x + width * 0.03, y + bannerH * 0.5, -0.5);
  leaf(x + width * 0.055, y + bannerH * 0.46, 0.4);
  leaf(x + bannerW - width * 0.065, y + bannerH * 0.5, 2.6);
  leaf(x + bannerW - width * 0.09, y + bannerH * 0.46, 2);

  ctx.fillStyle = "#243024";
  ctx.textAlign = "center";
  ctx.fillText(footer, width / 2, y + bannerH / 2 + 1);
  ctx.textAlign = "left";
}

function drawTitle(
  ctx: CanvasRenderingContext2D,
  facts: RestartCoverFacts,
  width: number,
  height: number,
) {
  const washW = width;
  ctx.fillStyle = WASH;
  ctx.fillRect(0, 0, width, height * 0.372);

  ctx.fillStyle = "#8ED44A";
  ctx.font = `700 ${Math.round(width * 0.13)}px ${FONT}`;
  ctx.textBaseline = "top";
  ctx.textAlign = "left";
  ctx.fillText("“", width * 0.03, height * 0.008);
  drawSun(ctx, width * 0.88, height * 0.055, width * 0.028);

  const left = width * 0.09;
  let cursorY = height * 0.07;
  const head = "重启";
  const day = facts.day;
  const headSize = fitFont(ctx, day ? `${head}${day}天` : head, width * 0.72, Math.round(width * 0.1));
  ctx.font = `700 ${headSize}px ${FONT}`;
  ctx.fillStyle = INK;
  ctx.fillText(head, left, cursorY);
  if (day) {
    const headW = ctx.measureText(head).width + width * 0.012;
    const numSize = Math.round(headSize * 1.12);
    ctx.font = `700 ${numSize}px ${FONT}`;
    const numW = ctx.measureText(day).width;
    const numX = left + headW;
    const numY = cursorY - numSize * 0.04;
    ctx.save();
    ctx.translate(numX + numW / 2, numY + numSize * 0.55);
    ctx.rotate(-0.04);
    roundRect(ctx, -numW / 2 - 10, -numSize * 0.42, numW + 20, numSize * 0.78, 14);
    ctx.fillStyle = LIME;
    ctx.fill();
    ctx.restore();
    ctx.font = `700 ${numSize}px ${FONT}`;
    ctx.fillStyle = INK;
    ctx.fillText(day, numX, numY);
    ctx.font = `700 ${headSize}px ${FONT}`;
    ctx.fillText("天", numX + numW + width * 0.012, cursorY);
  }
  cursorY += headSize * 1.02;

  for (const line of [facts.kicker, facts.headline]) {
    if (!line) continue;
    const size = fitFont(ctx, line, washW * 0.9, Math.round(width * 0.078));
    ctx.font = `700 ${size}px ${FONT}`;
    ctx.fillStyle = INK;
    ctx.fillText(line, left, cursorY);
    const lineW = ctx.measureText(line).width;
    brushUnderline(ctx, left, cursorY + size * 0.92, lineW, Math.max(10, size * 0.16));
    cursorY += size * 1.18;
  }
}

function loadPlate(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("重启系列封面底图加载失败"));
    image.src = src;
  });
}

/** Same illustrated frame every time. Only the words change. */
export async function composeRestartSeriesCover(
  facts: RestartCoverFacts,
  options?: { plate?: string },
): Promise<string> {
  const image = await loadPlate(options?.plate || RESTART_SERIES_PLATE);
  const width = 1080;
  const height = Math.round(width * (image.height / image.width));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法创建画布");

  ctx.drawImage(image, 0, 0, width, height);
  drawTitle(ctx, facts, width, height);
  drawChecklist(ctx, facts, width, height);
  drawAside(ctx, facts.aside, width, height);
  drawBanner(ctx, facts.footer, width, height);

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", 0.92),
  );
  if (!blob) throw new Error("封面合成失败");
  return URL.createObjectURL(blob);
}
