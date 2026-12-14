import { hasCfTextCreds, runCfText } from "@/lib/cf-text";
import type { CoverDistillInput } from "@/lib/cover-scene";
import {
  resolveCoverVisualPrompt,
  stripIgnoreNoteInstructions,
  userPromptIgnoresNoteTopic,
} from "@/lib/cover-scene";

function clip(value: string | undefined, max: number): string {
  return (value || "").replace(/\s+/g, " ").trim().slice(0, max);
}

function isIllustrationPrompt(text: string): boolean {
  return /扁平|插画|卡通|动漫|信息图|illustration|flat design/i.test(text);
}

function sanitizeVisualPrompt(raw: string, illustration: boolean, keepText = false): string {
  let text = raw
    .trim()
    .replace(/^```[\w]*\s*|\s*```$/g, "")
    .replace(/^["'`]+|["'`]+$/g, "")
    .replace(/^(prompt|关键词|提示词)\s*[:=：]\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();

  if (text.length < 12) return "";
  if (!illustration) {
    text = text.replace(/写实静物/g, "生活实拍");
  }
  if (keepText) {
    if (!/不要水印|no watermark/i.test(text)) text += "，不要水印，不要 logo";
  } else if (!/不要文字|no text/i.test(text)) {
    text += "，不要文字，不要水印，不要 logo";
  }
  if (
    !/人像|自拍|模特|肖像|selfie|portrait/i.test(text) &&
    !/不要正脸|不要脸|no faces/i.test(text)
  ) {
    text += "，不要正脸特写";
  }
  return text.slice(0, 700);
}

/**
 * Distill persona + title + body + optional user style into a Chinese visual prompt.
 * Uses the site text model (same CLOUDFLARE_* as note writing). Returns null on failure.
 */
export async function distillCoverPromptWithLlm(
  input: CoverDistillInput,
): Promise<string | null> {
  if (!hasCfTextCreds()) return null;

  const title = clip(input.title, 80);
  const body = clip(input.body, 420);
  const userVisual = clip(input.userPrompt, 200);
  if (!title && !body && !userVisual) return null;

  const illustration = isIllustrationPrompt(userVisual) || Boolean(input.seriesLook);
  const ignoreTopic = userPromptIgnoresNoteTopic(userVisual);

  const system = [
    "你为封面模型写中文生图提示词。",
    "只提取画面里能看见的东西：物品、场景、光线、材质、颜色、画风。",
    "输出一行中文短语，用逗号或顿号分隔。不要解释，不要标题原文。",
    ignoreTopic
      ? "只根据用户画面要求来写，不要发明标题或正文里的内容。"
      : "画面主题必须来自标题和正文；用户要求只改风格、构图、光线或禁忌。禁止另编水果、风景、饮料等无关静物。",
    input.seriesLook
      ? "这是同一系列的下一张。保持参考图的画风：插画就继续插画，照片就继续照片。不要改成手机随手拍，不要换一种媒介。"
      : illustration
      ? "风格必须服从用户（卡通/插画等），不要写成实拍照片，不要写手机随手拍、生活实拍。"
      : [
          "画面要有小红书活人感：像刚用完拿手机随手拍的，有使用痕迹、轻微凌乱、物品还摊着。",
          "禁止电商棚拍、产品精修、空荡静物台。不要写「写实静物」。",
          "必须包含：室内混合自然光，手机随手拍。",
        ].join(""),
    "必须包含：竖版 3:4 小红书封面。",
    input.seriesLook
      ? "必须包含：不要水印。可以保留参考图里的人物正脸和手写标题，不要换成另一套字体，也不要写乱码。"
      : "必须包含：不要文字，不要水印。",
    input.seriesLook
      ? "人物和构图跟参考图走。"
      : "默认不要正脸特写；可以有手、第一人称视角、正在使用的物品。",
    "不要画抽象情绪，把情绪换成具体物件。",
  ].join("");

  const user = [
    input.personaName ? `人设：${clip(input.personaName, 40)}` : "",
    input.background ? `领域：${clip(input.background, 40)}` : "",
    input.stage ? `阶段：${clip(input.stage, 40)}` : "",
    input.audience ? `读者：${clip(input.audience, 40)}` : "",
    input.voice ? `语气：${clip(input.voice, 40)}` : "",
    input.presetId ? `方向：${input.presetId}` : "",
    userVisual
      ? ignoreTopic
        ? `用户画面要求（只按这项，不使用标题正文）：${userVisual}`
        : `用户画面要求（风格/构图必须遵守，主题仍取自标题正文）：${userVisual}`
      : "",
    ignoreTopic ? "" : title ? `标题：${title}` : "",
    ignoreTopic ? "" : input.angle ? `角度：${clip(input.angle, 80)}` : "",
    ignoreTopic ? "" : body ? `正文：${body}` : "",
    "中文画面提示词：",
  ]
    .filter(Boolean)
    .join("\n");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);

  try {
    const { text } = await runCfText({
      system,
      user,
      maxTokens: 180,
      temperature: 0.2,
      signal: controller.signal,
    });
    const cleaned = sanitizeVisualPrompt(text, illustration, Boolean(input.seriesLook));
    if (!cleaned) return null;
    return cleaned;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Visual line for one note: title, body, and the user's image prompt. */
export async function noteCoverVisual(
  input: CoverDistillInput & { seriesLook?: boolean },
): Promise<string> {
  const typed = (input.userPrompt || "").trim();
  if (typed && userPromptIgnoresNoteTopic(typed)) {
    return stripIgnoreNoteInstructions(typed) || typed;
  }
  const fallback = resolveCoverVisualPrompt({ ...input, userPrompt: typed });
  const translated = await distillCoverPromptWithLlm({ ...input, userPrompt: typed });
  return [translated || fallback, typed].filter(Boolean).join(", ");
}

/**
 * Img2img prompt that stays on the reference.
 * A long scene rewrite makes Kolors abandon the GPT original.
 */
export function seriesReferencePrompt(title: string, userNote = ""): string {
  const topic = title.replace(/\s+/g, " ").trim().slice(0, 40);
  const note = userNote.replace(/\s+/g, " ").trim().slice(0, 80);
  return [
    "严格复刻参考图",
    "同一人物，同一张脸，同一发型，同一件衣服，同一姿势",
    "同一构图，同一插画笔触，同一配色，同一光线",
    "这是同一系列的下一张封面，不要重画成另一张图",
    "不要改成照片，不要改成手机实拍，不要换脸，不要改版式",
    topic ? `本篇主题只体现在一个小物件上：${topic}` : "",
    note ? `只补充这一点：${note}` : "",
  ]
    .filter(Boolean)
    .join("，");
}
