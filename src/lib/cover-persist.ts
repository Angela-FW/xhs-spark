"use client";

/** Generated covers: IndexedDB cache + optional Supabase `user_covers`. */

import {
  clearCloudCovers,
  deleteCloudCover,
  downloadCloudCover,
  fetchCloudCoverUpdatedAt,
  isCoverCloudConfigured,
  uploadCloudCover,
} from "@/lib/cloud-covers";

const DB_NAME = "xhs-spark-covers-v1";
const STORE = "covers";
const DB_VERSION = 1;
const CLOUD_JPEG_MAX_BYTES = 850_000;

type LocalCoverRecord = {
  v: 1;
  mime: string;
  updatedAt: string;
  buffer: ArrayBuffer;
};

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

function idbRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("封面存储失败"));
  });
}

function isLocalRecord(value: unknown): value is LocalCoverRecord {
  if (!value || typeof value !== "object") return false;
  const rec = value as LocalCoverRecord;
  return rec.v === 1 && rec.buffer instanceof ArrayBuffer && rec.buffer.byteLength > 0;
}

async function blobFromUrl(url: string): Promise<Blob> {
  try {
    const res = await fetch(url);
    if (res.ok) {
      const blob = await res.blob();
      if (blob.size > 0) return blob;
    }
  } catch {
    /* iOS Safari may fail fetch(blob:) / fetch(data:). */
  }
  if (typeof document === "undefined") throw new Error("读取封面失败");
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (!url.startsWith("blob:") && !url.startsWith("data:")) {
      img.crossOrigin = "anonymous";
    }
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth || img.width;
      canvas.height = img.naturalHeight || img.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reject(new Error("读取封面失败"));
        return;
      }
      ctx.drawImage(img, 0, 0);
      canvas.toBlob(
        (blob) => {
          if (!blob || blob.size === 0) reject(new Error("读取封面失败"));
          else resolve(blob);
        },
        "image/jpeg",
        0.92,
      );
    };
    img.onerror = () => reject(new Error("读取封面失败"));
    img.src = url;
  });
}

export async function readCoverBlob(source: string | Blob): Promise<Blob> {
  if (typeof Blob !== "undefined" && source instanceof Blob) {
    if (source.size === 0) throw new Error("封面数据为空");
    return source;
  }
  if (typeof source !== "string" || !source) throw new Error("读取封面失败");
  return blobFromUrl(source);
}

async function encodeJpeg(blob: Blob, quality: number): Promise<Blob> {
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return blob;
    ctx.drawImage(bitmap, 0, 0);
    const next = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", quality),
    );
    return next && next.size > 0 ? next : blob;
  } finally {
    bitmap.close();
  }
}

async function blobForCloud(blob: Blob): Promise<Blob> {
  let current = blob.type === "image/jpeg" ? blob : await encodeJpeg(blob, 0.85);
  if (current.size <= CLOUD_JPEG_MAX_BYTES) return current;
  for (const quality of [0.8, 0.72, 0.64]) {
    current = await encodeJpeg(blob, quality);
    if (current.size <= CLOUD_JPEG_MAX_BYTES) return current;
  }
  return current;
}

async function putLocalCover(
  postId: string,
  blob: Blob,
  updatedAt: string,
): Promise<void> {
  const record: LocalCoverRecord = {
    v: 1,
    mime: blob.type || "image/jpeg",
    updatedAt,
    buffer: await blob.arrayBuffer(),
  };
  const db = await openDb();
  try {
    await idbRequest(
      db.transaction(STORE, "readwrite").objectStore(STORE).put(record, postId),
    );
  } finally {
    db.close();
  }
}

async function getLocalCover(
  postId: string,
): Promise<{ blob: Blob; updatedAt: string } | null> {
  const db = await openDb();
  try {
    const value = await idbRequest(
      db.transaction(STORE, "readonly").objectStore(STORE).get(postId),
    );
    if (isLocalRecord(value)) {
      return {
        blob: new Blob([value.buffer], { type: value.mime || "image/jpeg" }),
        updatedAt: value.updatedAt || "",
      };
    }
    if (value instanceof Blob && value.size > 0) {
      return { blob: value, updatedAt: "" };
    }
    return null;
  } finally {
    db.close();
  }
}

/** Save to this device, then to the signed-in account when cloud is configured. */
export async function persistCoverImage(
  postId: string,
  source: string | Blob,
): Promise<string> {
  if (!postId) throw new Error("缺少笔记 ID");
  const blob = await blobForCloud(await readCoverBlob(source));
  const localAt = new Date().toISOString();
  let localOk = false;
  try {
    await putLocalCover(postId, blob, localAt);
    localOk = true;
  } catch (err) {
    console.error("local cover save failed", err);
  }
  if (isCoverCloudConfigured()) {
    try {
      const updatedAt = await uploadCloudCover(postId, blob);
      if (localOk) {
        try {
          await putLocalCover(postId, blob, updatedAt);
        } catch (err) {
          console.error("stamp local cover failed", err);
        }
      }
      return updatedAt;
    } catch (err) {
      const detail = err instanceof Error ? err.message : "未知错误";
      if (localOk) {
        throw new Error(`封面已保存在本机，但云端同步失败：${detail}`);
      }
      throw new Error(`封面保存失败：${detail}`);
    }
  }
  if (!localOk) throw new Error("封面保存失败");
  return localAt;
}

/** Returns a blob: URL the caller must revoke, or null if none stored. */
export async function loadCoverImageUrl(postId: string): Promise<string | null> {
  if (!postId) return null;
  const local = await getLocalCover(postId);
  let remoteUpdatedAt: string | null = null;
  try {
    remoteUpdatedAt = await fetchCloudCoverUpdatedAt(postId);
  } catch (err) {
    console.error("cover cloud meta failed", err);
  }
  const localStale =
    Boolean(remoteUpdatedAt) &&
    (!local || !local.updatedAt || local.updatedAt < remoteUpdatedAt!);
  if (local && !localStale) return URL.createObjectURL(local.blob);

  let blob: Blob | null = null;
  try {
    blob = await downloadCloudCover(postId);
  } catch (err) {
    console.error("download cloud cover failed", err);
  }
  if (blob) {
    try {
      await putLocalCover(postId, blob, remoteUpdatedAt || new Date().toISOString());
    } catch (err) {
      console.error("cache cloud cover failed", err);
    }
    return URL.createObjectURL(blob);
  }
  if (local) return URL.createObjectURL(local.blob);
  return null;
}

export async function deleteCoverImage(postId: string, strict = false): Promise<void> {
  if (!postId) return;
  if (strict && isCoverCloudConfigured()) await deleteCloudCover(postId);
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
    if (strict) throw err;
    console.error("delete local cover failed", err);
  }
  if (strict) return;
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
