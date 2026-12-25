import { NextRequest, NextResponse } from "next/server";
import { seriesReferencePrompt } from "@/lib/cover-distill-server";
import { buildCoverImagePrompt } from "@/lib/cover-prompt";
import { kolorsErrorMessage, kolorsImageBase64, runKolors } from "@/lib/cover-kolors";
import { missingSiliconflowKeyMessage, resolveSiliconflowKey } from "@/lib/cover-server";
import { requireUserForAi } from "@/lib/supabase-server";

export const runtime = "nodejs";

function jsonError(message: string, status: number, detail?: string) {
  return NextResponse.json(
    { error: message, ...(detail ? { detail: detail.slice(0, 400) } : {}) },
    { status },
  );
}

async function asImageJson(result: { b64?: string; url?: string }) {
  const b64 = await kolorsImageBase64(result);
  if (!b64) return jsonError("硅基流动图片下载失败", 502);
  return NextResponse.json({ data: [{ b64_json: b64 }] });
}

/**
 * Kolors img2img with the signed-in user's own SiliconFlow key.
 */
export async function POST(req: NextRequest) {
  try {
    const gate = await requireUserForAi(req);
    if (!gate.ok) return gate.response;

    const incoming = await req.formData();
    const image = incoming.get("image");
    const series = String(incoming.get("series") ?? "") === "1";
    const typedPrompt = String(incoming.get("prompt") ?? "").trim();
    const refMode = String(incoming.get("mode") ?? "") === "style" ? "style" : "keep";
    const prompt = series
      ? buildCoverImagePrompt(
          seriesReferencePrompt(
            String(incoming.get("title") ?? ""),
            String(incoming.get("userPrompt") ?? "") || typedPrompt,
          ),
        )
      : buildCoverImagePrompt(
          typedPrompt
            ? refMode === "style"
              ? typedPrompt
              : `${typedPrompt}. Keep the same person, pose, palette, and composition as the reference image.`
            : "",
        );

    if (!series && !typedPrompt) {
      return jsonError("需要 image 与 prompt", 400);
    }
    if (!image || !(image instanceof Blob) || !prompt) {
      return jsonError("需要 image 与 prompt", 400);
    }

    const apiKey = resolveSiliconflowKey(
      req.headers.get("x-siliconflow-key")?.trim() ||
        String(incoming.get("apiKey") ?? ""),
    );
    if (!apiKey) return jsonError(missingSiliconflowKeyMessage(), 401);

    const bytes = Buffer.from(await image.arrayBuffer());
    const mime = image.type || "image/jpeg";
    const dataUrl = `data:${mime};base64,${bytes.toString("base64")}`;
    const seed = Number(incoming.get("seed") ?? Date.now() % 100000) || 1;

    const result = await runKolors({
      apiKey,
      prompt,
      seed,
      image: dataUrl,
      refMode: series ? "keep" : refMode,
    });
    if (!result.ok) {
      return jsonError(kolorsErrorMessage(result.status, result.detail), result.status, result.detail);
    }
    return await asImageJson(result);
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : "代理失败", 500);
  }
}
