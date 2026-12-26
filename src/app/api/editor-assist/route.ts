import { hasCfTextCreds, runCfText } from "@/lib/cf-text";
import { CONTENT_SAFETY_RULE, violatingContentReason } from "@/lib/content-safety";
import {
  decorateWithIcons, emojiCount, parseTitles, textSimilarity, wantsNoteIcons, withoutEmoji,
} from "@/lib/editor-assistant";
import { isUnreadableTitle } from "@/lib/note-gen";
import { generateNoteTagsWithLlm } from "@/lib/note-tags-server";
import { normalizePersona, type CreatorPersona } from "@/lib/persona";
import { phraseWithin } from "@/lib/phrase";
import { requireUserForAi } from "@/lib/supabase-server";

export const maxDuration = 60;

function clip(value: unknown, limit: number) {
  return typeof value === "string" ? value.trim().slice(0, limit) : "";
}

function section(label: string, value: string) {
  return value ? `【${label}】\n${value}` : "";
}

const TITLE_RULES = [
  "你是小红书标题编辑。",
  CONTENT_SAFETY_RULE,
  "【修改要求】是最高优先级。每个标题都要明显体现这条要求。没有具体要求时，就写得更具体、更想点开。",
  "好标题要具体：带数字、时间、物件、结果或真实处境，口语化，让同类读者觉得「说的就是我」或者想知道后来怎样。",
  "每个标题换一种写法：数字清单、前后反差、提问、结果前置、身份标签、真实感受。",
  "不要和【当前已有标题】重复，也不要只换一两个字。",
  "含标点最多 20 个字，在意思完整处收住。当前标题带系列前缀（如「求职第N天｜」「改造第N步」）时保留同样前缀和同一个天数，不要改成下一档或按今天重算，除非要求里说要去掉。",
  "数字和经历只用人设、素材、正文里有的，不要编，也不要升级（面试邀请不是 offer，没提过的大厂、薪资不能加）。不要用「绝绝子」「yyds」「建议收藏」这类套话。",
  "输出 8 个标题，每行一个。不要编号、引号、解释。",
].join("\n");

const BODY_RULES = [
  "你是小红书笔记编辑，按用户的修改要求改这篇正文。",
  CONTENT_SAFETY_RULE,
  "【修改要求】是最高优先级。用户要什么就改什么：改语气、改结构、加一段、删一句、加图标或表情，都可以。不要把所有要求都理解成整篇重写。",
  "要求是加图标、表情或 emoji 时：在合适位置加入 3 到 6 个贴合内容的表情，原文句子尽量保留，不要借机重写全文。",
  "要求只是补充、加上某类内容时：在原文上补，其余句子尽量保留。",
  "要求针对整体（语气、风格、长度、开头结尾、结构、更口语、更有网感、更真诚等）时，全文都按要求改；要求只针对某一句或某一段时，只改那里，其余原样保留。",
  "原文里的事实（人物、数字、时间、经历、岗位名）要保留，不要编新的经历和数字。原有的章节名默认保留，除非要求改。",
  "原文很短时，按要求改语气、补一句或加图标即可，不要扩写成另一篇，也不要照抄标题或上一轮建议里原文没有的内容。",
  "这次只根据【正文】和【修改要求】改。标题、合集前文、人设只用来核对已有事实，不要把里面的新情节补进正文，除非用户明确要求补充。",
  "【最近对话】只用来理解用户还想改什么，不要把旧建议里的句子写进这次正文。",
  "改语气不能改事实：面试邀请不能写成 offer，几份不能写成几十份，没提过的大厂、日期、结果不能加。口语化靠句式和用词，不靠夸大。",
  "第一人称，像自己打字：短句，一段一两句，段与段空一行。少用套话和空洞总结。",
  "只改【正文】。不要把【当前标题】写进正文，也不要复述【最近对话】【已保存笔记原文】或其它栏目标题。",
  "用户没要求加表情时，不要主动加表情。不要额外补「继续加油」这类原文没有的收尾。",
].join("\n");

export async function POST(req: Request) {
  const gate = await requireUserForAi(req);
  if (!gate.ok) return gate.response;
  const input = await req.json().catch(() => null);
  const instruction = clip(input?.instruction, 1500);
  const kind = input?.kind;
  if (!instruction || (kind !== "titles" && kind !== "body" && kind !== "tags")) {
    return Response.json({ error: "请说明要怎么修改正文、标题或标签。" }, { status: 400 });
  }
  const blocked = violatingContentReason(instruction);
  if (blocked) return Response.json({ error: blocked }, { status: 400 });
  if (!hasCfTextCreds()) {
    return Response.json({ error: "文案模型尚未配置，原稿未修改。" }, { status: 503 });
  }
  if (typeof input.body !== "string" || input.body.length > 12000) {
    return Response.json({ error: "正文超过 12000 字，请分篇处理。" }, { status: 400 });
  }

  const body: string = input.body;
  const selection = clip(input.selection, 12000);
  const candidate = clip(input.candidate, 12000);
  const currentTitles: string[] = Array.isArray(input.titles)
    ? input.titles.filter((t: unknown): t is string => typeof t === "string").map((t: string) => t.trim()).slice(0, 10)
    : [];

  const system = kind === "titles"
    ? TITLE_RULES
    : [
        BODY_RULES,
        candidate ? "给了【上一轮候选稿】时，在候选稿基础上继续改。" : "",
        selection
          ? "这次只改【选中文字】。只输出替换它的新片段，不要输出选区前后的文字，也不要解释。"
          : "只输出改好的完整正文，不要标题、话题标签、解释、「修改后：」或【最近对话】之类的前缀。",
      ].filter(Boolean).join("\n");

  const user = [
    section("修改要求", instruction),
    section("当前标题", clip(input.title, 150)),
    kind === "titles" ? section("当前已有标题（不要重复）", currentTitles.join("\n")) : "",
    selection
      ? [section("选中文字", selection), section("选区所在的正文（只用来理解上下文）", body)].join("\n\n")
      : section(kind === "titles" ? "正文（用来找具体事实）" : "正文", kind === "titles" ? body.slice(0, 1500) : body),
    section("上一轮候选稿", candidate),
    section("最近对话", clip(input.dialogue, 2800)),
    section("已保存笔记原文（要看或要参考时必须用这里的原文，禁止重写）", clip(input.savedNotes, 6000)),
    section("人设与素材（参考事实，不要照抄）", clip(input.context, 4200)),
    `再次确认【修改要求】：${instruction}`,
  ].filter(Boolean).join("\n\n");

  const timeout = AbortSignal.timeout(50000);
  const signal = AbortSignal.any([req.signal, timeout]);
  const ask = (temperature: number, nudge = "") => runCfText({
    system,
    user: nudge ? `${user}\n\n${nudge}` : user,
    temperature,
    maxTokens: kind === "titles" ? 600 : 4096,
    signal,
  });

  try {
    if (kind === "tags") {
      const currentTags: string[] = Array.isArray(input.tags)
        ? input.tags.filter((t: unknown): t is string => typeof t === "string").map((t: string) => t.trim()).slice(0, 12)
        : [];
      const persona = normalizePersona((input.persona ?? null) as Partial<CreatorPersona> | null);
      const collectionName = clip(input.collectionName, 20) || undefined;
      const format = clip(input.format, 16) || "story";
      const angle = clip(input.angle, 160) || undefined;
      const title = clip(input.title, 150) || "笔记";
      let tags = await generateNoteTagsWithLlm({
        persona,
        title,
        body,
        angle,
        format,
        collectionName,
        instruction,
        avoidTags: currentTags,
        temperature: 0.7,
        signal,
      });
      if (
        currentTags.length &&
        tags.length === currentTags.length &&
        tags.every((t, i) => t === currentTags[i])
      ) {
        tags = await generateNoteTagsWithLlm({
          persona,
          title,
          body,
          angle,
          format,
          collectionName,
          instruction: `${instruction}（请换一批新的搜索词，不要和当前已有标签完全相同）`,
          avoidTags: currentTags,
          temperature: 0.9,
          signal,
        });
      }
      if (!tags.length) throw new Error("invalid tags");
      const tagBlock = violatingContentReason(tags.join(" "), currentTags.join(" "));
      if (tagBlock) return Response.json({ error: tagBlock }, { status: 502 });
      return Response.json({ tags });
    }

    if (kind === "titles") {
      const known = new Set(currentTitles);
      const titleDay = clip(input.titleHint || input.title, 150).match(/求职\s*第?\s*(\d+)\s*天/)?.[1] || "";
      const prefix = /前缀|系列/.test(instruction)
        ? ""
        : titleDay
          ? `求职第${titleDay}天｜`
          : clip(input.title, 150).match(/^[^｜|]*第\s*\d+\s*[天周步次篇][｜|]/)?.[0] ?? "";
      const fit = (title: string) => {
        let fitted = title;
        if (titleDay) fitted = fitted.replace(/求职\s*第?\s*\d+\s*天/, `求职第${titleDay}天`);
        if (prefix && !fitted.startsWith(prefix)) {
          const rest = phraseWithin(fitted.replace(/^[^｜|]*[｜|]/, ""), 20 - Array.from(prefix).length);
          fitted = rest ? prefix + rest : "";
        }
        if (Array.from(fitted).length > 20) fitted = phraseWithin(fitted, 20) ?? "";
        return fitted && !isUnreadableTitle(fitted) ? fitted : "";
      };
      const fresh = (text: string) => parseTitles(text, 8, fit).filter((t) => !known.has(t));
      let titles = fresh((await ask(0.9)).text);
      if (titles.length < 3) {
        const retry = fresh((await ask(1, "上一次的标题太少或和已有标题重复。这次写 8 个全新的、写法各不相同的标题。")).text);
        titles = [...new Set([...titles, ...retry])];
      }
      if (!titles.length) throw new Error("invalid titles");
      const titleBlock = violatingContentReason(titles.join("\n"), currentTitles.join("\n"));
      if (titleBlock) return Response.json({ error: titleBlock }, { status: 502 });
      return Response.json({ titles: titles.slice(0, 5) });
    }

    const source = candidate || selection || body;
    const iconRequest = wantsNoteIcons(instruction);
    const unchanged = (text: string) => {
      if (!source.trim()) return false;
      if (iconRequest) {
        return emojiCount(text) <= emojiCount(source)
          || textSimilarity(withoutEmoji(text), withoutEmoji(source)) < 0.72;
      }
      return text.trim() === source.trim() || textSimilarity(text, source) >= 0.99;
    };
    const leaked = (text: string) =>
      (!!selection && selection !== body.trim() && text.includes(body.trim())) ||
      /【(?:最近对话|已保存笔记原文|修改要求|当前标题|人设与素材)/.test(text);
    const retryNudge = iconRequest
      ? "上一次没有在保留原文的前提下加上图标。只在原句旁边加 3 到 6 个贴合内容的 emoji，不要新增段落、小标题或原文没有的事实。"
      : "上一次几乎没有改动。这次必须按【修改要求】改到位，不能原样交回。不要把标题写进正文，用户没要求时不要加表情。";
    const stripTitle = (value: string) => {
      const title = clip(input.title, 150);
      return title && value.startsWith(title) ? value.slice(title.length).replace(/^\s+/, "") : value;
    };
    let { text } = await ask(selection ? 0.7 : 0.6);
    text = stripTitle(text);
    if (!text.trim() || leaked(text) || unchanged(text)) {
      ({ text } = await ask(0.85, retryNudge));
      text = stripTitle(text);
    }
    if (iconRequest && (!text.trim() || leaked(text) || unchanged(text))) {
      text = decorateWithIcons(source);
    }
    if (!text.trim() || leaked(text)) throw new Error("invalid replacement");
    if (unchanged(text)) {
      return Response.json({
        error: iconRequest
          ? "这次没有在保留原文的前提下加上图标。可以再说一次「在正文里加几个表情，原文别改」。"
          : "模型这次没有改动原文。换个更具体的说法试试，比如「开头改成一句反问」。",
      }, { status: 502 });
    }
    const outputBlock = violatingContentReason(text, source);
    if (outputBlock) return Response.json({ error: outputBlock }, { status: 502 });
    return Response.json({ text });
  } catch {
    return Response.json({
      error: timeout.aborted ? "生成超时，请重试。" : "没有得到可用的修改建议，请调整要求后重试。",
    }, { status: 502 });
  }
}
