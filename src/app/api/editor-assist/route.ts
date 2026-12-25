import { hasCfTextCreds, runCfText } from "@/lib/cf-text";
import { parseTitles, textSimilarity } from "@/lib/editor-assistant";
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
  "【修改要求】是最高优先级。每个标题都要明显体现这条要求。没有具体要求时，就写得更具体、更想点开。",
  "好标题要具体：带数字、时间、物件、结果或真实处境，口语化，让同类读者觉得「说的就是我」或者想知道后来怎样。",
  "每个标题换一种写法：数字清单、前后反差、提问、结果前置、身份标签、真实感受。",
  "不要和【当前已有标题】重复，也不要只换一两个字。",
  "含标点最多 20 个字，在意思完整处收住。当前标题带系列前缀（如「求职第N天｜」「改造第N步」）时保留同样前缀，除非要求里说要去掉。",
  "数字和经历只用人设、素材、正文里有的，不要编，也不要升级（面试邀请不是 offer，没提过的大厂、薪资不能加）。不要用「绝绝子」「yyds」「建议收藏」这类套话。",
  "输出 8 个标题，每行一个。不要编号、引号、解释。",
].join("\n");

const BODY_RULES = [
  "你是小红书笔记编辑，按用户的修改要求改写正文。",
  "【修改要求】是最高优先级。改完以后，读者要能一眼看出确实按要求改了，不能原样交回。",
  "先判断修改范围：要求针对整体（语气、风格、长度、开头结尾、结构、更口语、更有网感、更真诚等）时，全文都按要求重写；要求只针对某一句或某一段时，只改那里，其余原样保留。",
  "原文里的事实（人物、数字、时间、经历、岗位名）要保留，不要编新的经历和数字。原有的章节名默认保留，除非要求改。",
  "改语气不能改事实：面试邀请不能写成 offer，几份不能写成几十份，没提过的大厂、日期、结果不能加。口语化靠句式和用词，不靠夸大。",
  "第一人称，像自己打字：短句，一段一两句，段与段空一行。少用套话和空洞总结。",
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
          : "只输出改好的完整正文，不要标题、话题标签、解释或「修改后：」之类的前缀。",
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
      return Response.json({ tags });
    }

    if (kind === "titles") {
      const known = new Set(currentTitles);
      const prefix = /前缀|系列/.test(instruction)
        ? "" : clip(input.title, 150).match(/^[^｜|]*第\s*\d+\s*[天周步次篇][｜|]/)?.[0] ?? "";
      const fit = (title: string) => {
        let fitted = title;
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
      return Response.json({ titles: titles.slice(0, 5) });
    }

    const source = candidate || selection || body;
    const unchanged = (text: string) => !!source.trim() && textSimilarity(text, source) >= 0.99;
    const leaked = (text: string) =>
      !!selection && selection !== body.trim() && text.includes(body.trim());
    let { text } = await ask(selection ? 0.7 : 0.6);
    if (!text.trim() || leaked(text) || unchanged(text)) {
      ({ text } = await ask(0.85, "上一次几乎没有改动。这次必须按【修改要求】明显改写，不能原样交回。"));
    }
    if (!text.trim() || leaked(text)) throw new Error("invalid replacement");
    if (unchanged(text)) {
      return Response.json({ error: "模型这次没有改动原文。换个更具体的说法试试，比如「开头改成一句反问」。" }, { status: 502 });
    }
    return Response.json({ text });
  } catch {
    return Response.json({
      error: timeout.aborted ? "生成超时，请重试。" : "没有得到可用的修改建议，请调整要求后重试。",
    }, { status: 502 });
  }
}
