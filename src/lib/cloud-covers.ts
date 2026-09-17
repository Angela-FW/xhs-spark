"use client";

import { getSupabaseBrowser } from "@/lib/supabase-browser";

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    const timer = window.setTimeout(() => {
      reader.abort();
      reject(new Error("读取封面超时"));
    }, 20_000);
    reader.onload = () => {
      window.clearTimeout(timer);
      const result = String(reader.result || "");
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => {
      window.clearTimeout(timer);
      reject(reader.error ?? new Error("读取封面失败"));
    };
    reader.readAsDataURL(blob);
  });
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x2000;
  for (let i = 0; i < bytes.length; i += chunk) {
    const slice = bytes.subarray(i, i + chunk);
    binary += String.fromCharCode.apply(null, Array.from(slice));
  }
  return btoa(binary);
}

async function blobToBase64Safe(blob: Blob): Promise<string> {
  try {
    const encoded = await blobToBase64(blob);
    if (encoded) return encoded;
  } catch {
    /* FileReader can hang or fail on iOS; fall through. */
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return bytesToBase64(bytes);
}

function base64ToBlob(b64: string, mime: string): Blob {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

function cloudCoverError(message: string): Error {
  if (/user_covers|schema cache|does not exist|Could not find/i.test(message)) {
    return new Error(
      "云端还没有封面表，请在 Supabase SQL Editor 执行 schema.sql（含 user_covers）",
    );
  }
  if (/row-level security|RLS|permission denied|42501/i.test(message)) {
    return new Error(
      "封面表权限不足，请在 SQL Editor 执行 supabase/migration-fix-rls.sql",
    );
  }
  if (/payload|too large|413|request entity|value too long/i.test(message)) {
    return new Error("封面太大，云端拒绝保存，请稍后重试");
  }
  return new Error(message);
}

function isFatalCoverError(message: string): boolean {
  return /user_covers|schema cache|does not exist|Could not find|row-level security|RLS|permission denied|42501|payload|too large|413/i.test(
    message,
  );
}

async function currentUserId(): Promise<string | null> {
  const sb = getSupabaseBrowser();
  if (!sb) return null;
  const { data, error } = await sb.auth.getSession();
  if (error) throw cloudCoverError(error.message);
  return data.session?.user.id ?? null;
}

async function requireUserId(): Promise<string> {
  const sb = getSupabaseBrowser();
  if (!sb) throw new Error("云端未配置");
  let userId = await currentUserId();
  if (!userId) {
    const { data, error } = await sb.auth.getUser();
    const missing =
      error &&
      /session missing|not logged|Auth session missing|invalid claim/i.test(
        error.message,
      );
    if (error && !missing) throw cloudCoverError(error.message);
    userId = data.user?.id ?? null;
  }
  if (!userId) throw new Error("未登录，封面无法同步到云端");
  return userId;
}

export function isCoverCloudConfigured(): boolean {
  return Boolean(getSupabaseBrowser());
}

export async function fetchCloudCoverUpdatedAt(
  postId: string,
): Promise<string | null> {
  if (!postId) return null;
  const sb = getSupabaseBrowser();
  if (!sb) return null;
  const userId = await currentUserId();
  if (!userId) return null;
  const { data, error } = await sb
    .from("user_covers")
    .select("updated_at")
    .eq("user_id", userId)
    .eq("post_id", postId)
    .maybeSingle();
  if (error) throw cloudCoverError(error.message);
  const updatedAt = data?.updated_at;
  return typeof updatedAt === "string" && updatedAt ? updatedAt : null;
}

export async function uploadCloudCover(
  postId: string,
  blob: Blob,
): Promise<string> {
  if (!postId) throw new Error("缺少笔记 ID");
  const sb = getSupabaseBrowser();
  if (!sb) return new Date().toISOString();
  const userId = await requireUserId();
  const mime = blob.type || "image/jpeg";
  const data = await blobToBase64Safe(blob);
  if (!data) throw new Error("封面编码失败");
  const updatedAt = new Date().toISOString();
  let lastMessage = "云端保存失败";
  for (let i = 0; i < 3; i++) {
    const { error } = await sb.from("user_covers").upsert(
      {
        user_id: userId,
        post_id: postId,
        mime,
        data,
        updated_at: updatedAt,
      },
      { onConflict: "user_id,post_id" },
    );
    if (!error) return updatedAt;
    lastMessage = error.message;
    if (isFatalCoverError(error.message)) throw cloudCoverError(error.message);
    await new Promise((resolve) => window.setTimeout(resolve, 400 * (i + 1)));
  }
  throw cloudCoverError(lastMessage);
}

export async function downloadCloudCover(postId: string): Promise<Blob | null> {
  if (!postId) return null;
  const sb = getSupabaseBrowser();
  if (!sb) return null;
  const userId = await currentUserId();
  if (!userId) return null;
  const { data, error } = await sb
    .from("user_covers")
    .select("mime, data")
    .eq("user_id", userId)
    .eq("post_id", postId)
    .maybeSingle();
  if (error) throw cloudCoverError(error.message);
  if (!data?.data) return null;
  const mime = (data.mime as string) || "image/jpeg";
  try {
    return base64ToBlob(data.data as string, mime);
  } catch {
    const res = await fetch(`data:${mime};base64,${data.data as string}`);
    if (!res.ok) return null;
    return res.blob();
  }
}

export async function deleteCloudCover(postId: string): Promise<void> {
  if (!postId) return;
  const sb = getSupabaseBrowser();
  if (!sb) return;
  const userId = await currentUserId();
  if (!userId) return;
  const { error } = await sb
    .from("user_covers")
    .delete()
    .eq("user_id", userId)
    .eq("post_id", postId);
  if (error) throw cloudCoverError(error.message);
}

export async function clearCloudCovers(): Promise<void> {
  const sb = getSupabaseBrowser();
  if (!sb) return;
  const userId = await currentUserId();
  if (!userId) return;
  const { error } = await sb.from("user_covers").delete().eq("user_id", userId);
  if (error) throw cloudCoverError(error.message);
}
