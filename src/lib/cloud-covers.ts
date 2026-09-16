"use client";

import { getSupabaseBrowser } from "@/lib/supabase-browser";

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error("读取封面失败"));
    reader.readAsDataURL(blob);
  });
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
  return new Error(message);
}

async function currentUserId(): Promise<string | null> {
  const sb = getSupabaseBrowser();
  if (!sb) return null;
  const { data, error } = await sb.auth.getSession();
  if (error) throw cloudCoverError(error.message);
  return data.session?.user.id ?? null;
}

export async function uploadCloudCover(postId: string, blob: Blob): Promise<void> {
  if (!postId) return;
  const sb = getSupabaseBrowser();
  if (!sb) return;
  const userId = await currentUserId();
  if (!userId) return;
  const mime = blob.type || "image/jpeg";
  const data = await blobToBase64(blob);
  const { error } = await sb.from("user_covers").upsert(
    {
      user_id: userId,
      post_id: postId,
      mime,
      data,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id,post_id" },
  );
  if (error) throw cloudCoverError(error.message);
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
  const res = await fetch(`data:${mime};base64,${data.data as string}`);
  if (!res.ok) return null;
  return res.blob();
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
