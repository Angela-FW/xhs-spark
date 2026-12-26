import { Converter } from "opencc-js/t2cn";
import { cfTextCreds, hasCfTextCreds, CF_TEXT_MISSING_CREDS } from "@/lib/cf-text";
import { requireUserForAi } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 60;

const MODEL = "@cf/openai/whisper-large-v3-turbo";
const MAX_BYTES = 3 * 1024 * 1024;
// Never pin the language: Chinese stays Chinese, English stays English. The hint only asks for 简体.
const PROMPT = "以下是普通话或英文的口述，中文使用简体。";

const toSimplified = Converter({ from: "t", to: "cn" });

const FULL_WIDTH: Record<string, string> = { ",": "，", ".": "。", "?": "？", "!": "！", ";": "；", ":": "：" };

/** Whisper emits ASCII punctuation after Chinese; make it full-width. English sentences are left alone. */
function fullWidthAfterChinese(text: string): string {
  return text.replace(/([\u4e00-\u9fff])([,.?!;:])(?!\d)/g, (_, han: string, mark: string) => han + FULL_WIDTH[mark]);
}

function stripPromptEcho(text: string): string {
  return text
    .replace(/^以下是普通话或英文的口述[，,。.\s]*(?:中文使用简体[。.\s]*)?/u, "")
    .replace(/^中文使用简体[。.\s]*/u, "")
    .trim();
}

export async function POST(req: Request) {
  const gate = await requireUserForAi(req);
  if (!gate.ok) return gate.response;
  if (!hasCfTextCreds()) {
    await gate.release();
    return Response.json({ error: CF_TEXT_MISSING_CREDS }, { status: 503 });
  }

  const form = await req.formData().catch(() => null);
  const file = form?.get("audio");
  if (!(file instanceof Blob) || file.size < 1000) {
    await gate.release();
    return Response.json({ error: "没有录到声音，请重试。" }, { status: 400 });
  }
  if (file.size > MAX_BYTES) {
    await gate.release();
    return Response.json({ error: "录音太长了，请控制在 60 秒内。" }, { status: 413 });
  }

  const { id, token } = cfTextCreds();
  const audio = Buffer.from(await file.arrayBuffer()).toString("base64");
  try {
    const upstream = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${id}/ai/run/${MODEL}`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          audio,
          task: "transcribe",
          vad_filter: true,
          initial_prompt: PROMPT,
          condition_on_previous_text: false,
        }),
        signal: AbortSignal.any([req.signal, AbortSignal.timeout(45000)]),
      },
    );
    const data = (await upstream.json().catch(() => null)) as {
      success?: boolean;
      result?: { text?: string };
      errors?: { message?: string }[];
    } | null;
    if (!upstream.ok || data?.success === false) {
      throw new Error(data?.errors?.[0]?.message || `transcribe ${upstream.status}`);
    }
    const text = stripPromptEcho(fullWidthAfterChinese(toSimplified((data?.result?.text ?? "").trim())));
    if (!text) {
      await gate.release();
      return Response.json({ error: "没有听清，请再说一次。" }, { status: 422 });
    }
    return Response.json({ text });
  } catch {
    await gate.release();
    return Response.json({ error: "语音识别失败，请重试。" }, { status: 502 });
  }
}
