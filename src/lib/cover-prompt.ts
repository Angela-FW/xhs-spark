import {
  parseCoverBrief,
  type CoverBrief,
} from "@/lib/cover-compose";

/** Catalog still-life is what makes Kolors look dead; these tokens push a phone snapshot. */
export const COVER_LIVED_IN_LOOK =
  "手机随手拍, 生活实拍, 有使用痕迹, 轻微生活凌乱, 不是棚拍静物";

export const COVER_LIVED_IN_LOOK_EN =
  "candid iPhone snapshot, lived-in everyday scene, use traces, slight mess, not a product studio";

const ILLUSTRATION_RE =
  /扁平|插画|卡通|信息图|数据卡片|illustration|flat design/i;
const LIVED_IN_RE =
  /随手拍|实拍|活人感|使用痕迹|生活凌乱|candid|lived-in|phone snapshot|iPhone snapshot/i;
const FACE_RE = /人像|人物|自拍|模特|肖像|正脸|selfie|portrait/i;
const NO_PERSON_RE = /不要人物|不要人|无人|no people|no person/i;

/** Kolors is bilingual; keep 3:4 snapshot constraints and never paint cover copy. */
export function buildCoverImagePrompt(raw: string): string {
  const text = raw.trim().slice(0, 900);
  const brief = parseCoverBrief(text);

  if (brief.wantsText) {
    return uniqueJoin([
      "抽象留白背景",
      "竖版 3:4 封面",
      "中心大面积空白",
      "不要人物",
      "不要脸",
      "不要文字",
      "不要数字",
      "不要 logo",
      brief.color || "柔和低饱和配色",
      "纸质纹理",
    ]);
  }

  const illustration = ILLUSTRATION_RE.test(text);
  const wantsFace = FACE_RE.test(text);
  const bansPerson = NO_PERSON_RE.test(text);
  const seriesLook = /同一系列|沿用参考图|参考图的画风/.test(text);
  const borrowedLook = /参考所给图片的/.test(text);

  return uniqueJoin([
    text,
    illustration || seriesLook || borrowedLook || LIVED_IN_RE.test(text) ? null : COVER_LIVED_IN_LOOK,
    "竖版 3:4",
    illustration || seriesLook || borrowedLook || wantsFace || bansPerson ? null : "可有手入镜, 不要正脸特写",
    seriesLook ? "保留参考图的手写标题风格，不要写乱码" : "不要文字",
    seriesLook ? null : "不要字母",
    seriesLook ? null : "不要汉字",
    "不要水印",
    "不要 logo",
  ]);
}

function uniqueJoin(parts: Array<string | null | undefined>): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of parts) {
    if (!part) continue;
    for (const token of part.split(",")) {
      const t = token.replace(/\s+/g, " ").trim();
      if (!t) continue;
      const key = t.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(t);
    }
  }
  return out.join(", ");
}

export function shouldComposeTextLocally(prompt: string): boolean {
  return parseCoverBrief(prompt).wantsText;
}

export function getCoverBrief(prompt: string): CoverBrief {
  return parseCoverBrief(prompt);
}
