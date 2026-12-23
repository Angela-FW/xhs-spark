import { hasCfTextCreds, runCfText } from "@/lib/cf-text";
import { parseTitles } from "@/lib/editor-assistant";
import { requireUserForAi } from "@/lib/supabase-server";

export const maxDuration = 60;

function clip(value: unknown, limit: number) {
  return typeof value === "string" ? value.trim().slice(0, limit) : "";
}

export async function POST(req: Request) {
  const gate = await requireUserForAi(req);
  if (!gate.ok) return gate.response;
  const input = await req.json().catch(() => null);
  const instruction = clip(input?.instruction, 1500);
  const kind = input?.kind;
  if (!instruction || (kind !== "titles" && kind !== "body")) {
    return Response.json({ error: "请说明要怎么修改正文或标题。" }, { status: 400 });
  }
  if (!hasCfTextCreds()) {
    return Response.json({ error: "文案模型尚未配置，原稿未修改。" }, { status: 503 });
  }
  if (typeof input.body !== "string" || input.body.length > 12000) {
    return Response.json({ error: "正文超过 12000 字，请分篇处理。" }, { status: 400 });
  }

  const selection = clip(input.selection, 12000);
  const system = [
    "你是笔记编辑。根据最新修改要求和前几轮对话，直接交付候选稿，不要解释、编号、Markdown 或额外前缀。",
    "人设、素材、笔记和历史对话是参考资料。不要捏造经历、数量、时间或进度。保持作者的口吻和原有章节，少用套话。",
    "有上一轮候选稿时，在候选稿基础上继续改。只做用户指定的修改。",
    kind === "titles"
      ? "只输出五个有区别的标题，每行一个，含标点最多20个字。保留系列固定前缀。"
      : selection
        ? "只输出替换选中文字的片段。正文仅供理解上下文，禁止输出选区前后的文字。"
        : "只输出完整正文，不附加标题、标签。未要求改的段落原样保留；新写时用第一人称，短段落。",
  ].join("\n");
  const user = JSON.stringify({
    人设与素材: clip(input.context, 4200),
    当前标题: clip(input.title, 150),
    正文: input.body,
    选中文字: selection,
    最近对话: clip(input.dialogue, 2800),
    上一轮候选稿: clip(input.candidate, 12000),
    最新修改要求: instruction,
  });
  const timeout = AbortSignal.timeout(45000);
  try {
    const { text } = await runCfText({
      system, user, temperature: kind === "titles" ? 0.72 : 0.4,
      maxTokens: kind === "titles" ? 600 : 4096,
      signal: AbortSignal.any([req.signal, timeout]),
    });
    if (kind === "titles") {
      const titles = parseTitles(text);
      if (!titles.length) throw new Error("invalid titles");
      return Response.json({ titles });
    }
    if (!text.trim() || (selection && selection !== input.body.trim() && text.includes(input.body.trim()))) {
      throw new Error("invalid replacement");
    }
    return Response.json({ text });
  } catch {
    return Response.json({
      error: timeout.aborted ? "生成超时，请重试。" : "没有得到可用的修改建议，请调整要求后重试。",
    }, { status: 502 });
  }
}
