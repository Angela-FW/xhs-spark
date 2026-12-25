import { COVER_LIVED_IN_LOOK_EN } from "@/lib/cover-prompt";
import { normalizePresetId, type ContentMix } from "@/lib/persona";

export type CoverDistillInput = {
  title?: string;
  body?: string;
  angle?: string;
  /** What the user typed in the cover prompt box (may be empty). */
  userPrompt?: string;
  presetId?: string;
  contentMix?: string;
  format?: string;
  personaName?: string;
  background?: string;
  audience?: string;
  stage?: string;
  voice?: string;
  /** Continuing a series cover: keep the reference medium, don't restyle as a snapshot. */
  seriesLook?: boolean;
};

type Rule = { test: RegExp; value: string };

const SCENE_RULES: Rule[] = [
  {
    test: /通勤妆|地铁妆|出门妆|五分钟.*妆|妆步骤/,
    value:
      "commute makeup kit, train window ledge, compact powder, eyeliner, lipstick, smartphone timer, morning light",
  },
  {
    test: /空瓶|回购|贵妇/,
    value:
      "used skincare bottles on a messy wooden vanity, cotton pads, candid phone photo",
  },
  {
    test: /试色|口红|唇釉|唇膏|踩雷/,
    value:
      "just-used lipstick, tissue swatch, bathroom counter clutter, iPhone snapshot",
  },
  {
    test: /眼线|画飘/,
    value: "eyeliner pen, cotton swabs, small mirror, bathroom shelf, messy makeup station",
  },
  {
    test: /眼影|这一盘/,
    value:
      "open eyeshadow palette with used pans, brush set down, messy vanity, mixed light",
  },
  {
    test: /底妆|卡粉|脱妆/,
    value:
      "foundation bottle, stained beauty sponge, powder compact half open, lived-in vanity",
  },
  {
    test: /卸妆|敏感肌|护肤|素颜/,
    value:
      "skincare in use, wet cotton pad, bathroom sink with water droplets, morning after washing",
  },
  {
    test: /眉毛|修容/,
    value: "brow pencil, spoolie, tiny mirror, product close-up",
  },
  {
    test: /约会妆|日常妆/,
    value: "two makeup pouches, daily kit vs evening kit, vanity top",
  },
  {
    test: /刷子|清洁/,
    value: "makeup brushes in a cup, soapy sink, bathroom after cleaning",
  },
  {
    test: /收纳|桌面|阳台|小户型|软装/,
    value:
      "lived-in small apartment corner, plants, rumpled linen, charging cable, warm lamp",
  },
  {
    test: /油耗|停车|车内|试驾|开车/,
    value:
      "car interior after driving, keys tossed, coffee in cup holder, phone mount, daylight, no driver face",
  },
  {
    test: /简历|投递|STAR|岗位/,
    value:
      "printed resume with notes, open laptop, coffee ring, window light, first-person desk POV",
  },
  {
    test: /面试/,
    value:
      "notebook, half-drunk water, tangled earphones, cafe table, interview-day snapshot",
  },
  {
    test: /做饭|家常|下厨|探店/,
    value:
      "home-cooked food just served, steam, everyday crockery, crumbs, warm kitchen light",
  },
];

const OBJECT_RULES: Rule[] = [
  { test: /口红|唇/, value: "lipstick" },
  { test: /眼线/, value: "eyeliner pen" },
  { test: /眼影/, value: "eyeshadow palette" },
  { test: /底妆|粉底/, value: "foundation bottle" },
  { test: /粉扑|美妆蛋/, value: "makeup sponge" },
  { test: /空瓶/, value: "empty product bottles" },
  { test: /刷子/, value: "makeup brushes" },
  { test: /镜子/, value: "compact mirror" },
  { test: /通勤|地铁|公交/, value: "transit window and tote bag" },
  { test: /手机/, value: "smartphone" },
  { test: /简历/, value: "printed resume" },
  { test: /笔记本|电脑/, value: "laptop" },
  { test: /咖啡/, value: "coffee cup" },
  { test: /植物|阳台/, value: "indoor plants" },
  { test: /钥匙/, value: "car keys" },
];

const STYLE_RULES: Rule[] = [
  { test: /简洁|极简|简约/, value: "minimal clean composition" },
  { test: /浅紫|淡紫|紫色/, value: "soft lavender tones" },
  { test: /暖色|珊瑚|橙色/, value: "warm coral accents" },
  { test: /冷色|蓝色/, value: "cool blue tones" },
  { test: /卡通|动漫/, value: "cartoon illustration, cel shading, not a photo" },
  { test: /扁平|插画/, value: "flat illustration, not a photo" },
  { test: /活人感|随手拍|实拍/, value: "candid phone snapshot, lived-in, use traces" },
  { test: /摄影|写实|写真/, value: "photorealistic photography" },
  { test: /浅景深|特写/, value: "shallow depth of field, close-up" },
  { test: /自然光|窗光/, value: "soft natural window light" },
];

function sourceText(input: CoverDistillInput): string {
  return [
    input.userPrompt,
    input.personaName,
    input.background,
    input.audience,
    input.stage,
    input.title,
    input.angle,
    input.body,
  ]
    .map((s) => s?.trim() || "")
    .filter(Boolean)
    .join("\n");
}

/** Old client dumps Chinese title/body into the prompt; treat that as empty. */
export function normalizeUserCoverPrompt(raw?: string): string {
  const t = raw?.trim() || "";
  if (!t) return "";
  if (
    /^(Xiaohongshu vertical cover|Vertical note cover)/i.test(t) &&
    /title:|body cues:|theme:/i.test(t)
  ) {
    return "";
  }
  return t;
}

export function coverPromptHasHeavyCjk(text: string): boolean {
  const chars = text.replace(/\s/g, "");
  if (!chars) return false;
  const cjk = (chars.match(/[\u3400-\u9fff]/g) || []).length;
  return cjk / chars.length > 0.18;
}

/** True only when the user clearly says not to use the note title/body as image content. */
export function userPromptIgnoresNoteTopic(raw?: string): boolean {
  const compact = (raw || "").replace(/\s+/g, "");
  if (!compact) return false;
  return (
    /(?:不要|别|不用|请勿|无需|忽略)(?:再)?(?:按照|按着|按|参考|根据|结合|基于|用)?(?:这篇)?(?:正文|标题和正文|正文和标题|笔记(?:内容)?|标题(?:内容)?)(?:内容)?(?:生成|出图|来画)?/.test(
      compact,
    ) ||
    /不参考(?:这篇)?(?:正文|标题|笔记)/.test(compact) ||
    /只(?:按|用)(?:这段|提示词|我(?:写|填)的)/.test(compact) ||
    /ignore(?:the)?(?:title|body|note|article)/i.test(raw || "") ||
    /don'?t (?:use|follow) (?:the )?(?:title|body|note)/i.test(raw || "")
  );
}

/** Drop the ignore-instruction clause so Kolors does not try to paint it. */
export function stripIgnoreNoteInstructions(raw: string): string {
  return raw
    .replace(
      /[^，。；;\n]*(?:不要|别|不用|请勿|无需|忽略|不参考)[^，。；;\n]*(?:正文|标题|笔记)[^，。；;\n]*/g,
      " ",
    )
    .replace(/只(?:按|用)(?:这段)?(?:提示词|我(?:写|填)的)[^，。；;\n]*/g, " ")
    .replace(
      /ignore(?:\s+the)?(?:\s+title|\s+body|\s+note|\s+article)[^,.;\n]*/gi,
      " ",
    )
    .replace(/\s+/g, " ")
    .trim();
}

function defaultScene(presetId?: string, contentMix?: string): string {
  const preset = normalizePresetId(presetId);
  const mix = (contentMix || "") as ContentMix;
  if (preset === "beauty") {
    return "messy everyday makeup vanity in use, open products, cotton pads, candid phone photo";
  }
  if (preset === "home") {
    return "lived-in small home corner, rumpled linen, plants, charging cable, warm lamp";
  }
  if (preset === "auto") {
    return "real car interior after a drive, keys tossed, coffee cup, phone mount, daylight, no driver face";
  }
  if (preset === "resign" || mix === "job") {
    return "desk in use, resignation papers, cardboard box, laptop half-open, coffee ring, first-person POV";
  }
  if (preset === "career-daily" || mix === "career") {
    return "office desk mid-work, notebook with notes, tea, cables, candid snapshot";
  }
  return "everyday lived-in lifestyle snapshot, used objects, warm mixed light";
}

function collectHits(rules: Rule[], text: string): string[] {
  const hits: string[] = [];
  for (const rule of rules) {
    if (!rule.test.test(text)) continue;
    if (rule.value && !hits.includes(rule.value)) hits.push(rule.value);
  }
  return hits;
}

function translateUserBits(userPrompt: string): string {
  if (!userPrompt) return "";
  const styles = collectHits(STYLE_RULES, userPrompt);
  const objects = collectHits(OBJECT_RULES, userPrompt);
  const scenes = collectHits(SCENE_RULES, userPrompt);
  const latin = userPrompt
    .replace(/[\u3400-\u9fff]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return [...scenes.slice(0, 1), ...objects.slice(0, 4), ...styles, latin]
    .filter(Boolean)
    .join(", ");
}

function uniqueKeywords(parts: Array<string | null | undefined>): string {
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
  return out.join(", ").slice(0, 700);
}

/**
 * Turn title + body + optional user notes into visual keywords for Kolors.
 * Rule-based fallback when the LLM distill is unavailable.
 */
export function distillCoverVisualPrompt(input: CoverDistillInput): string {
  const userPrompt = normalizeUserCoverPrompt(input.userPrompt);
  const topicText = [
    input.personaName,
    input.background,
    input.audience,
    input.title,
    input.angle,
    input.body,
  ]
    .map((s) => s?.trim() || "")
    .filter(Boolean)
    .join("\n");
  const all = sourceText({ ...input, userPrompt });

  const topicScenes = collectHits(SCENE_RULES, topicText);
  const userScenes = collectHits(SCENE_RULES, userPrompt);
  const objects = collectHits(OBJECT_RULES, all).slice(0, 5);
  const styles = collectHits(STYLE_RULES, all);
  const userBits = translateUserBits(userPrompt);

  const scene =
    userScenes[0] ||
    topicScenes[0] ||
    defaultScene(input.presetId, input.contentMix);

  const wantsPerson = /人像|人物|自拍|模特|肖像|selfie|portrait/i.test(
    `${userPrompt}\n${topicText}`,
  );
  const illustration = /卡通|插画|扁平|动漫|illustration|flat design/i.test(
    `${userPrompt} ${styles.join(" ")}`,
  );
  const keepMedium = Boolean(input.seriesLook);

  return uniqueKeywords([
    userBits,
    scene,
    objects.join(", "),
    styles.join(", "),
    keepMedium
      ? "same medium and rendering style as the reference image"
      : illustration
        ? "illustrated vertical cover, stylized, not a live-action photo"
        : COVER_LIVED_IN_LOOK_EN,
    "vertical 3:4 cover",
    keepMedium ? null : illustration ? "soft illustrated lighting" : "mixed indoor and window light",
    keepMedium || illustration ? null : "natural colors, slight film grain",
    keepMedium ? null : "shallow depth of field",
    wantsPerson
      ? "natural candid person, correct anatomy"
      : illustration
        ? "no face close-up"
        : "first-person POV or hands using objects, no face close-up",
    "no text, no letters, no Chinese characters, no watermark, no logo",
  ]);
}

export function resolveCoverVisualPrompt(
  input: CoverDistillInput & { prompt?: string },
): string {
  const typed = normalizeUserCoverPrompt(input.userPrompt);
  if (typed && userPromptIgnoresNoteTopic(typed)) {
    return stripIgnoreNoteInstructions(typed) || typed;
  }

  const hasTopic = Boolean(input.title?.trim() || input.body?.trim());
  const raw = (input.prompt || "").trim();

  if (hasTopic || typed) {
    return distillCoverVisualPrompt({ ...input, userPrompt: typed });
  }
  if (raw && !coverPromptHasHeavyCjk(raw)) return raw;
  return distillCoverVisualPrompt({
    ...input,
    userPrompt: "",
    title: input.title || raw,
  });
}
