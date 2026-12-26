import { NextResponse } from "next/server";
import {
  CF_TEXT_MISSING_CREDS,
  hasCfTextCreds,
  runCfText,
} from "@/lib/cf-text";
import { sanitizeSeriesContext } from "@/lib/collection-series";
import { diaryBodyMissesDay } from "@/lib/note-gen";
import { diaryDayInText } from "@/lib/persona-planners";
import { buildLocalNoteTags } from "@/lib/note-tags";
import { generateNoteTagsWithLlm } from "@/lib/note-tags-server";
import { normalizePersona } from "@/lib/persona";
import { clipPrompt, userPersonaPrompt } from "@/lib/persona-brief";
import { requireUserForAi } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 60;

type NoteGenerateBody = {
  title?: string;
  angle?: string;
  format?: string;
  pillar?: string;
  persona?: {
    name?: string;
    age?: number;
    gender?: string;
    stage?: string;
    voice?: string;
    audience?: string;
    background?: string;
    contentMix?: string;
    trustAnchors?: string[];
    noteTags?: string[];
  };
  extraNote?: string;
  previousBody?: string;
  collectionName?: string;
  /** Keep the user's hand-edited sentences; only fold in new 补充当下情况. */
  preserveUserEdit?: boolean;
  series?: {
    name?: string;
    earlier?: { title?: string; excerpt?: string }[];
    sections?: string[];
    openRoles?: string[];
    kind?: "diary" | "outline";
  };
};

function formatRule(format: string, contentMix: string): string {
  if (format === "tips") {
    return "8. 结构：开头一句点题 → 3～4 条可执行做法（每条一两句）→ 一句收尾。";
  }
  if (contentMix === "life") {
    return "8. 结构：当天具体场景或物件 → 实际怎么过的 → 一句真实感受，不要升华成人生宣言。";
  }
  if (format === "emotion") {
    return "8. 结构：先写此刻状态和具体发生 → 落到一个可核对的细节 → 轻轻给一个出口，不要文学比喻。";
  }
  return "8. 结构：当下状态（天数、投递、消息、心情）→ 具体发生了什么 → 若补充里有项目/动作就写开 → 一句收住。";
}

function compactText(value: string): string {
  return value.replace(/\s/g, "").replace(/[，。！？、,.!?;；:："“”'‘’]/g, "");
}

/** Every line the user wrote must still be present. New facts may be added around them. */
function keepsUserWording(previous: string, next: string): boolean {
  const lines = previous
    .split(/\n+/)
    .map((line) => compactText(line))
    .filter((line) => line.length >= 2);
  if (!lines.length) return true;
  const got = compactText(next);
  return lines.every((line) => got.includes(line));
}

/** Spends one of an anonymous user's free generations; a failed attempt gives it back. */
export async function POST(req: Request) {
  const gate = await requireUserForAi(req, { quota: "counted" });
  if (!gate.ok) return gate.response;
  let res: Response;
  try {
    res = await generate(req);
  } catch (err) {
    await gate.release();
    throw err;
  }
  if (!res.ok) await gate.release();
  return res;
}

async function generate(req: Request): Promise<Response> {
  let input: NoteGenerateBody;
  try {
    input = (await req.json()) as NoteGenerateBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (!hasCfTextCreds()) {
    return NextResponse.json({ error: CF_TEXT_MISSING_CREDS }, { status: 503 });
  }

  const title = String(input.title || "").trim().slice(0, 80);
  if (!title) {
    return NextResponse.json({ error: "title is required" }, { status: 400 });
  }

  const angle = String(input.angle || "").trim().slice(0, 160);
  const format = String(input.format || "story").trim();
  const contentMix = String(input.persona?.contentMix || "").trim();
  const name = String(input.persona?.name || "").trim().slice(0, 40);
  const age = Number(input.persona?.age) || 0;
  const gender = String(input.persona?.gender || "").trim().slice(0, 8);
  const stage = String(input.persona?.stage || "").trim().slice(0, 400);
  const voice = String(input.persona?.voice || "").trim().slice(0, 1500);
  const audience = String(input.persona?.audience || "").trim().slice(0, 240);
  const background = String(input.persona?.background || "").trim().slice(0, 400);
  const trustAnchors = (input.persona?.trustAnchors || [])
    .map((item) => String(item).trim())
    .filter(Boolean)
    .slice(0, 8);
  const noteTags = (input.persona?.noteTags || [])
    .map((item) => String(item).trim())
    .filter(Boolean)
    .slice(0, 12);
  const extra = String(input.extraNote || "")
    .replace(/[ \t]+\n/g, "\n")
    .trim()
    .slice(0, 2000);
  const previousBody = String(input.previousBody || "")
    .replace(/[ \t]+\n/g, "\n")
    .trim()
    .slice(0, 2500);
  const preserveUserEdit = Boolean(input.preserveUserEdit) && Boolean(previousBody);
  const series = sanitizeSeriesContext(input.series);
  const diarySeries = series?.kind === "diary" || series?.name === "求职日记";
  const diaryDay = diaryDayInText(title);
  const sectionBlock = series?.sections?.length
    ? [
        diarySeries
          ? "【必须沿用的章节】这是求职日记的下一篇。先写一段开篇（求职第几天，以及这一个间隔里的状态），然后按下面顺序写。章节名用这些原词，不要增删，不要合并成一篇没有章节的散文："
          : "【必须沿用的章节】这是该系列的固定结构。先写一小段开篇，然后按下面顺序写。章节名用这些原词，不要增删，不要改名，不要合并成一篇没有章节的散文。每节只写这一篇的新事实：",
        ...series.sections.map((section, index) => `${index + 1}. ${section}`),
        diarySeries
          ? "「求职进度」里每一条写成「岗位名：状态。详情：…」。前面已经写明挂掉的岗位不要再列。还在进行的岗位只更新新状态。"
          : "",
        diarySeries && series.openRoles?.length
          ? `上一篇还在记录的岗位（用来衔接，不要原样抄）：\n${series.openRoles.join("\n")}`
          : "",
      ]
        .filter(Boolean)
        .join("\n")
    : "";
  const seriesBlock = series
    ? [
        series.earlier.length
          ? [
              `【同合集已写内容】合集「${series.name}」，按时间从早到晚：`,
              ...series.earlier.map((note, index) => {
                const lines = [`${index + 1}. 标题：${note.title || "（无标题）"}`];
                if (note.excerpt) lines.push(`已写：${note.excerpt}`);
                return lines.join("\n");
              }),
            ].join("\n")
          : `【合集】「${series.name}」。这篇先把固定结构立住，后面的同系列笔记会沿用这些章节。`,
        sectionBlock,
      ]
        .filter(Boolean)
        .join("\n")
    : "";

  const jobRhythm = contentMix === "job" || contentMix === "career";
  const rhythm = preserveUserEdit
    ? []
    : series?.sections?.length
      ? ["节奏：按【必须沿用的章节】分段，短句换行。同一系列的每一篇都用这些章节，不要改成没有章节的三段式范文。"]
      : jobRhythm
      ? [
          "节奏参考（只学换行和具体，不要抄情节，更不要用下面的情节替换用户事实或人设）：",
          "又过了一周，投递还是这个节奏。",
          "已读不回很常见，主动来的岗位匹配度也不高。",
          "偶尔会闷一下，但当天该发的简历还是发完了。",
          "",
          "空档期没有空着。",
          "把正在做的项目又推进了一版，把能写进简历的结果记下来。",
          "",
          "慢慢来，先把这件事做完整。",
        ]
      : [
          "节奏参考（只学换行。情节必须来自人设、信任锚点和补充，不要改成求职）：",
          "周末把一件具体的小事做完。",
          "没有写成鸡汤，也没有换成另一套人设。",
          "",
          "细节就停在眼前能核对的物件和动作上。",
        ];

  const system = [
    "你是图文博主，用第一人称写能直接发的日记体正文。",
    "硬性规则：",
    "0. 先逐句读【用户自己写的人设提示词】。节奏、写什么、不写什么、事实和口气都按用户原话。推荐结构和范文都不能改掉用户写明的要求。人设和补充里没写过的经历不要编。",
    diaryDay
      ? `0b. 这篇是求职第${diaryDay}天。开篇必须写「求职第${diaryDay}天」。不要改成别的天数，不要写成失业第几天来代替，也不要按今天的日期重算。上一篇是更早的一天，这一篇只往后这一档。`
      : "",
    "1. 只输出正文，不要标题、不要话题标签、不要解释。",
    "2. 短句、频繁换行，一段一两句，段与段空一行。像自己打字，不像小作文。",
    preserveUserEdit
      ? "3. 【补充当下情况】里正文还没有的事实要补进去。已经出现过的不要重复写一遍。"
      : contentMix === "life"
        ? "3. 【补充当下情况】是必用事实，每次生成（含重新生成）都必须写进正文。除此之外只写人设提示词里有的事实，不要改名，不要删，不要换成求职情节。"
        : "3. 【补充当下情况】是必用事实，每次生成（含重新生成）都必须写进正文。除此之外只写人设提示词里有的事实，不要为了像范文去编提示词里没有的岗位、猎头或已读不回。",
    "4. 没有写过的经历、项目、对话、数量、时间不要编。素材少时就写眼前能核对的动作，不要用船、深海、被抛弃、海浪这类文学隐喻。",
    "5. 禁止空话：坚持不懈、不可思议、赋能、底层逻辑、一定要加油。规划黑话也不要：变量、节律、耗竭、复盘清单。",
    preserveUserEdit
      ? "6. 不要为了凑字数改写。长度跟着用户原文走。"
      : "6. 必须写满 550～900 字。每一句都要写完，不能停在半个词或半个数字上，也不要把标题从中间截断后当成正文开头。专有名词可保留英文（AI Agent、PM、JD）。可用 0～3 个 emoji 做小节标记（如 💡✨），不要堆。",
    preserveUserEdit
      ? "7. 正文是用户已经亲手改过的成稿。必须原样保留用户的句子、换行和段落顺序。禁止换开头，禁止重排，禁止换成另一篇。只把【补充当下情况】里尚未写过的事实，用同样的口气补进最合适的位置。用户写过的句子不要改词。"
      : series?.sections?.length
        ? "7. 若给了上一版正文：章节顺序不要换。可以换每节里的句子，但【补充当下情况】以及上一版已经写进去的事实，一条都不能丢。"
        : "7. 若给了上一版正文：换开头和段落顺序，但【补充当下情况】以及上一版已经写进去的事实，一条都不能丢。",
    preserveUserEdit || series?.sections?.length ? null : formatRule(format, contentMix),
    series
      ? preserveUserEdit
        ? "9. 【同合集已写内容】只用来避免和前文矛盾。不得因此改写用户已经写好的句子。"
        : series.sections?.length
          ? diarySeries
            ? "9. 若给了【必须沿用的章节】：正文必须按那些章节写，章节名保持原词。口吻接上前文，不要把前面的场景再讲一遍，也不要编合集和补充里没有的面试、offer 或数字。补充当下情况写进对应章节。"
            : "9. 若给了【必须沿用的章节】：正文必须按那些章节写，章节名和顺序保持原词。同一系列后面的笔记也用这一套。口吻接上前文，不要把前面的场景再讲一遍。补充当下情况写进对应章节。"
          : "9. 若给了【同合集已写内容】：这是该合集的后续篇。口吻和已经发生的事实要接得上，不要把前面的场景再讲一遍，也不要推翻前面的说法。合集里没有、本篇补充也没有的新经历不要编。补充当下情况仍然优先。"
      : null,
    ...rhythm,
  ]
    .filter((line): line is string => line !== null)
    .join("\n");

  const promptBlock = clipPrompt(
    userPersonaPrompt({
      name,
      age,
      gender,
      background,
      stage,
      voice,
      audience,
      trustAnchors,
      noteTags,
    }),
    2000,
  );
  const user = [
    [
      "【用户自己写的人设提示词】写之前逐句读完，全部遵守：",
      promptBlock,
      contentMix === "life"
        ? "内容方向：生活记录。不要写成求职或面试。"
        : contentMix === "career"
          ? "内容方向：在职成长。"
          : contentMix === "job"
            ? "内容方向：求职重启。"
            : "",
    ]
      .filter(Boolean)
      .join("\n"),
    extra
      ? `【必用事实·补充当下情况】必须全部写进正文，重新生成时也不得删减：\n${extra}`
      : "",
    `标题：${title}`,
    diaryDay ? `【本篇天数】求职第${diaryDay}天。正文里的求职天数必须是这个数字。` : "",
    angle ? `写作角度：${angle}` : "",
    seriesBlock,
    previousBody
      ? preserveUserEdit
        ? `【用户已改过的正文】必须原样保留，只补进还没写过的补充事实：\n${previousBody}`
        : `上一版正文（请换一种叙述；上面的补充和上一版的事实必须保留）：\n${previousBody}`
      : "",
    preserveUserEdit
      ? "请输出补完的全文。用户原来的句子要还在，不要整篇重写。"
      : extra
        ? "请直接写正文。补充当下情况必须全部用上。"
        : "请直接写正文。",
  ]
    .filter(Boolean)
    .join("\n");

  const dayMisses = (body: string) => {
    if (!diaryDay || preserveUserEdit) return false;
    return diaryBodyMissesDay(title, body);
  };

  try {
    let text = "";
    let model = "";
    for (let round = 0; round < 2; round++) {
      const result = await runCfText({
        system,
        user: round
          ? `${user}\n\n上一版把求职天数写错了。这篇只能写求职第${diaryDay}天，开篇就写这个天数，不要改成别的数字。`
          : user,
        maxTokens: preserveUserEdit ? 2200 : 1800,
        temperature: preserveUserEdit ? 0.2 : round ? 0.4 : 0.75,
      });
      text = result.text;
      model = result.model;
      if (!dayMisses(text)) break;
    }

    const prevLen = previousBody.replace(/\s/g, "").length;
    const minLen = preserveUserEdit
      ? Math.max(20, Math.min(220, Math.floor(prevLen * 0.5)))
      : 220;
    if (text.replace(/\s/g, "").length < minLen) {
      return NextResponse.json({ error: "模型返回过短" }, { status: 502 });
    }
    if (dayMisses(text)) {
      return NextResponse.json({ error: "正文天数和标题不一致" }, { status: 502 });
    }
    if (preserveUserEdit && !keepsUserWording(previousBody, text)) {
      return NextResponse.json(
        { error: "补充没能写进去，已保留你改过的正文" },
        { status: 502 },
      );
    }

    let tags: string[] | undefined;
    if (!preserveUserEdit) {
      const fullPersona = normalizePersona({
        name,
        age,
        gender,
        stage,
        voice,
        audience,
        background,
        contentMix: (contentMix as "job" | "career" | "life") || "life",
        trustAnchors,
        noteTags,
      });
      const collectionName =
        String(input.collectionName || "").trim().slice(0, 20) || series?.name || undefined;
      try {
        tags = await generateNoteTagsWithLlm({
          persona: fullPersona,
          title,
          body: text,
          angle,
          format,
          collectionName,
          signal: AbortSignal.timeout(9000),
        });
      } catch {
        tags = buildLocalNoteTags({
          persona: fullPersona,
          post: { format: (format as "story" | "tips" | "emotion") || "story", pillar: "restart" },
          title,
          body: text,
          angle,
          collectionName,
        });
      }
    }

    return NextResponse.json({ body: text, tags, model });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "生成失败";
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}
