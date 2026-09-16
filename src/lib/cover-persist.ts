"use client";

/** Generated covers: IndexedDB cache + optional Supabase `user_covers`. */

import {
  clearCloudCovers,
  deleteCloudCover,
  downloadCloudCover,
  uploadCloudCover,
} from "@/lib/cloud-covers";

const DB_NAME = "xhs-spark-covers-v1";
const STORE = "covers";
const DB_VERSION = 1;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("本机无法保存封面"));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error ?? new Error("打开封面存储失败"));
  });
}

async function blobFromUrl(url: string): Promise<Blob> {
  const res = await fetch(url);
  if (!res.ok) throw new Error("读取封面失败");
  return res.blob();
}

function idbRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("封面存储失败"));
  });
}

async function putLocalCover(postId: string, blob: Blob): Promise<void> {
  const db = await openDb();
  try {
    await idbRequest(
      db.transaction(STORE, "readwrite").objectStore(STORE).put(blob, postId),
    );
  } finally {
    db.close();
  }
}

async function getLocalCover(postId: string): Promise<Blob | null> {
  const db = await openDb();
  try {
    const blob = await idbRequest(
      db.transaction(STORE, "readonly").objectStore(STORE).get(postId),
    );
    if (!(blob instanceof Blob) || blob.size === 0) return null;
    return blob;
  } finally {
    db.close();
  }
}

/** Save to this device, then to the signed-in account when cloud is configured. */
export async function persistCoverImage(
  postId: string,
  sourceUrl: string,
): Promise<void> {
  if (!postId || !sourceUrl) return;
  const blob = await blobFromUrl(sourceUrl);
  await putLocalCover(postId, blob);
  try {
    await uploadCloudCover(postId, blob);
  } catch (err) {
    const detail = err instanceof Error ? err.message : "未知错误";
    throw new Error(`封面已保存在本机，但云端同步失败：${detail}`);
  }
}

/** Returns a blob: URL the caller must revoke, or null if none stored. */
export async function loadCoverImageUrl(postId: string): Promise<string | null> {
  if (!postId) return null;
  const local = await getLocalCover(postId);
  if (local) return URL.createObjectURL(local);
  let blob: Blob | null = null;
  try {
    blob = await downloadCloudCover(postId);
  } catch (err) {
    console.error("download cloud cover failed", err);
  }
  if (blob) {
    try {
      await putLocalCover(postId, blob);
    } catch (err) {
      console.error("cache cloud cover failed", err);
    }
    return URL.createObjectURL(blob);
  }
  return null;
}

export async function deleteCoverImage(postId: string): Promise<void> {
  if (!postId) return;
  try {
    const db = await openDb();
    try {
      await idbRequest(
        db.transaction(STORE, "readwrite").objectStore(STORE).delete(postId),
      );
    } finally {
      db.close();
    }
  } catch (err) {
    console.error("delete local cover failed", err);
  }
  try {
    await deleteCloudCover(postId);
  } catch (err) {
    console.error("delete cloud cover failed", err);
  }
}

export async function clearAllCoverImages(): Promise<void> {
  try {
    const db = await openDb();
    try {
      await idbRequest(
        db.transaction(STORE, "readwrite").objectStore(STORE).clear(),
      );
    } finally {
      db.close();
    }
  } catch (err) {
    console.error("clear local covers failed", err);
  }
  try {
    await clearCloudCovers();
  } catch (err) {
    console.error("clear cloud covers failed", err);
  }
}
