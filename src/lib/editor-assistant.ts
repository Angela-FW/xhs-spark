export type EditTarget = "body" | "titles" | "cover";
export type TextRange = { start: number; end: number };
export type EditValue =
  | { kind: "body"; body: string; userEdited: boolean }
  | { kind: "titles"; titles: string[]; titleIndex: number }
  | { kind: "cover"; image: Blob | null; prompt: string };

export type Revision = {
  time: number;
  label: string;
  value: EditValue;
};

export const targets = { body: "正文", titles: "标题", cover: "封面" };

export function inferTarget(input: string, fallback: EditTarget): EditTarget {
  const action = input.match(/(?:生成|写|改|换|调整|优化|润色|做|给我|出|设计|画)(?:一下|一个|几个|一张|一组|一篇|\d+个|新的|个|下|一|新|的|这篇|这张|\s)*(标题|正文|封面|图片|配图)/);
  const field = action?.[1] ?? input.match(/封面|图片|配图|标题|正文/)?.[0];
  if (!field) return fallback;
  if (field === "标题") return "titles";
  if (field === "正文") return "body";
  return "cover";
}

// Offsets are the UTF-16 offsets provided by the textarea, not string matches.
export function replaceRange(body: string, range: TextRange | null, text: string) {
  if (!range) return text;
  if (range.start < 0 || range.end > body.length || range.start >= range.end) {
    throw new Error("选区已失效，请重新选择。");
  }
  return body.slice(0, range.start) + text + body.slice(range.end);
}

export function parseTitles(raw: string): string[] {
  const titles = raw.split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.、)）:：])\s*/, "").trim())
    .filter((title) => title && Array.from(title).length <= 20);
  return [...new Set(titles)].slice(0, 5);
}

// Keep images out of planner_state and localStorage. A failed checkpoint must
// abort the edit, not silently leave an irreversible change.
export const HISTORY_LIMIT = 20;

export async function editorHistory(key: string, add?: Revision): Promise<Revision[]> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("restart-editor-history-v1", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("revisions");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    return await new Promise<Revision[]>((resolve, reject) => {
      const tx = db.transaction("revisions", add ? "readwrite" : "readonly");
      const store = tx.objectStore("revisions");
      const req = store.get(key);
      let entries: Revision[] = [];
      req.onsuccess = () => {
        entries = req.result ?? [];
        if (add) {
          entries = [add, ...entries].slice(0, HISTORY_LIMIT);
          store.put(entries, key);
        }
      };
      tx.oncomplete = () => resolve(entries);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
