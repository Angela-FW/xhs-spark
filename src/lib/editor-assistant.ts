export type EditTarget = "body" | "titles" | "tags" | "cover";
export type TextRange = { start: number; end: number };
export type EditValue =
  | { kind: "body"; body: string; userEdited: boolean; insightIds?: string[]; tags?: string[] }
  | { kind: "titles"; titles: string[]; titleIndex: number }
  | { kind: "tags"; tags: string[] }
  | { kind: "cover"; image: Blob | null; prompt: string };

export type Revision = {
  time: number;
  label: string;
  value: EditValue;
};

export type SavedNoteDraft = {
  titles?: string[];
  titleIndex?: number;
  body?: string;
  tags?: string[];
};

export type SavedNotePost = {
  id: string;
  week: number;
  indexInWeek: number;
  titleHint: string;
  status?: string;
  publishedAt?: string;
  collectionId?: string;
  lane?: string;
  draft?: SavedNoteDraft;
};

function diaryDayInText(text: string): number {
  const re = /求职\s*第?\s*(\d+)\s*天/g;
  let max = 0;
  let matched: RegExpExecArray | null;
  while ((matched = re.exec(text))) max = Math.max(max, Number(matched[1]));
  return max;
}

function diaryDayOfNote(note: SavedNotePost): number {
  const hint = diaryDayInText(note.titleHint || "");
  if (hint) return hint;
  const titles = note.draft?.titles ?? [];
  const selected = titles[note.draft?.titleIndex ?? 0] || titles[0] || "";
  return diaryDayInText(selected) || diaryDayInText(note.draft?.body || "");
}

export const targets = { body: "正文", titles: "标题", tags: "标签", cover: "封面" };

const EDIT_INTENT =
  /改|换|生成|润色|优化|调整|重写|精简|扩写|续写|补充|写一篇|写一版|写得|改成|换成|按这篇/;
const LOOKUP_ASK =
  /给我|看看|看一下|找出|找到|调出|打开|发我|发给我|贴出来|原文|内容|写了什么|是什么/;
const LOOKUP_REF =
  /那篇|这篇笔记|上一篇|上一条|之前|已发布|笔记|求职\s*第?\s*\d+\s*天|第\s*\d+\s*天/;

/** User wants an existing saved note, not a rewrite of the current draft. */
export function isSavedNoteRequest(input: string): boolean {
  const text = input.trim();
  if (!text || EDIT_INTENT.test(text)) return false;
  if (/(标题|标签|封面|配图|图片|图标|表情)/.test(text) && !/笔记/.test(text)) return false;
  return LOOKUP_ASK.test(text) && LOOKUP_REF.test(text);
}

function savedTitle(post: SavedNotePost, live?: SavedNoteDraft) {
  const titles = live?.titles ?? post.draft?.titles ?? [];
  const index = live?.titleIndex ?? post.draft?.titleIndex ?? 0;
  return titles[index]?.trim() || titles.find((title) => title.trim()) || post.titleHint || "";
}

function savedBody(post: SavedNotePost, live?: SavedNoteDraft) {
  return (live?.body ?? post.draft?.body ?? "").trim();
}

function requestedDay(query: string): number {
  const diary = diaryDayInText(query);
  if (diary) return diary;
  const bare = query.match(/第\s*(\d+)\s*天/);
  return bare ? Number(bare[1]) : 0;
}

function isBefore(post: SavedNotePost, current: SavedNotePost) {
  return (
    current.week > post.week ||
    (current.week === post.week && current.indexInWeek > post.indexInWeek)
  );
}

function noteDay(post: SavedNotePost) {
  return diaryDayOfNote(post) || diaryDayInText(savedTitle(post));
}

function noteScore(post: SavedNotePost, current: SavedNotePost) {
  let score = 0;
  if (post.status === "published") score += 50;
  if (savedBody(post)) score += 20;
  if (post.id !== current.id) score += 10;
  if (post.collectionId && post.collectionId === current.collectionId) score += 5;
  if (post.lane && post.lane === current.lane) score += 3;
  return score;
}

function mentionsSavedNote(query: string) {
  return /上一篇|上一条|之前|已发布|参考|那篇|求职\s*第?\s*\d+\s*天|第\s*\d+\s*天/.test(query);
}

/** Find the saved note the user named, preferring a published original. */
export function findSavedNotes(
  posts: SavedNotePost[],
  current: SavedNotePost,
  query: string,
): SavedNotePost[] {
  const day = requestedDay(query);
  const wantsPrevious = /上一篇|上一条|之前那篇|之前发布|已发布/.test(query);
  const withContent = posts.filter((post) => savedBody(post) || post.status === "published");

  let matched = withContent;
  if (day) {
    matched = withContent.filter((post) => noteDay(post) === day);
  } else if (wantsPrevious) {
    matched = withContent.filter((post) => post.id !== current.id && isBefore(post, current));
    const sameSeries = matched.filter((post) =>
      current.collectionId
        ? post.collectionId === current.collectionId
        : current.lane
          ? post.lane === current.lane
          : true,
    );
    if (sameSeries.length) matched = sameSeries;
    return matched
      .sort((a, b) => b.week - a.week || b.indexInWeek - a.indexInWeek)
      .slice(0, 1);
  } else {
    const keys = query.replace(/[把的那篇笔记给我一下看看找出来原文内容]/g, "").trim();
    if (keys.length >= 2) {
      matched = withContent.filter((post) =>
        `${savedTitle(post)}${post.titleHint}${post.draft?.body ?? ""}`.includes(keys.slice(0, 12)),
      );
    } else {
      matched = [];
    }
  }

  return [...matched]
    .sort((a, b) => noteScore(b, current) - noteScore(a, current) || b.week - a.week)
    .slice(0, 1);
}

export function formatSavedNote(post: SavedNotePost, live?: SavedNoteDraft): string {
  const title = savedTitle(post, live);
  const body = savedBody(post, live);
  const tags = (live?.tags ?? post.draft?.tags ?? []).map((tag) => tag.trim()).filter(Boolean);
  const status = post.status === "published"
    ? `已发布${post.publishedAt ? ` · ${post.publishedAt}` : ""}`
    : post.status === "drafted"
      ? "已起草"
      : "待写";
  if (!body) return `找到了「${title}」（${status}），但还没有保存正文。`;
  return [status, title, "", body, tags.length ? `\n${tags.join(" ")}` : ""].join("\n").trim();
}

export function missingSavedNoteMessage(posts: SavedNotePost[], query: string): string {
  const published = posts
    .filter((post) => post.status === "published" && savedBody(post))
    .sort((a, b) => (b.publishedAt || "").localeCompare(a.publishedAt || ""))
    .slice(0, 5)
    .map((post) => `· ${savedTitle(post)}`);
  const day = requestedDay(query);
  const head = day
    ? `没有找到求职第${day}天的已保存笔记。`
    : "没有找到你说的那篇已保存笔记。";
  return published.length
    ? `${head}\n最近已发布的有：\n${published.join("\n")}`
    : `${head}日历里还没有带正文的已发布笔记。`;
}

export function lookupSavedNoteAnswer(
  posts: SavedNotePost[],
  current: SavedNotePost,
  query: string,
  live?: SavedNoteDraft,
): string {
  const found = findSavedNotes(posts, current, query);
  if (!found.length) return missingSavedNoteMessage(posts, query);
  return found
    .map((post) => formatSavedNote(post, post.id === current.id ? live : undefined))
    .join("\n\n");
}

/** Full originals for the model when the user names or asks to follow a saved note. */
export function savedNotesForPrompt(
  posts: SavedNotePost[],
  current: SavedNotePost,
  query: string,
  live?: SavedNoteDraft,
): string {
  if (!isSavedNoteRequest(query) && !mentionsSavedNote(query)) return "";
  return findSavedNotes(posts, current, query)
    .map((post) => formatSavedNote(post, post.id === current.id ? live : undefined))
    .join("\n\n")
    .slice(0, 6000);
}

const NOTE_ICON_REQUEST = /图标|表情|emoji|颜文字/i;
const BODY_EDIT_HINT =
  /图标|表情|emoji|颜文字|开头|结尾|段落|分段|语气|口语|网感|加一句|删掉这|这段/;

/** User wants emoji or icons added to the note text, not a new cover. */
export function wantsNoteIcons(input: string): boolean {
  const text = input.replace(/\s+/g, "");
  if (!NOTE_ICON_REQUEST.test(text)) return false;
  if (/(封面|配图|图片)/.test(text) && !/(正文|笔记里|文中)/.test(text)) return false;
  return true;
}

export function emojiCount(text: string): number {
  return Array.from(text.matchAll(/\p{Extended_Pictographic}/gu)).length;
}

export function withoutEmoji(text: string): string {
  return text.replace(/\p{Extended_Pictographic}/gu, "");
}

const NOTE_ICONS = ["✨", "📝", "💡", "📌", "🌿", "📎"];

/** Add a few note icons without changing the original sentences. */
export function decorateWithIcons(body: string): string {
  if (!body.trim()) return body;
  let index = 0;
  return body.replace(/[^。！？!?\n]+[。！？!?]?/g, (sentence) => {
    if (!sentence.trim() || emojiCount(sentence) > 0) return sentence;
    const icon = NOTE_ICONS[index % NOTE_ICONS.length];
    index += 1;
    const trimmed = sentence.replace(/\s+$/u, "");
    const gap = sentence.slice(trimmed.length);
    return `${trimmed} ${icon}${gap}`;
  }).replace(/ +$/u, "");
}

function looksLikeBodyEdit(input: string): boolean {
  return wantsNoteIcons(input) || BODY_EDIT_HINT.test(input);
}

/** The field the request names, or null when it doesn't name one. */
export function explicitTarget(input: string): EditTarget | null {
  const action = input.match(/(?:生成|写|改|换|调整|优化|润色|做|给我|出|设计|画)(?:一下|一个|几个|一张|一组|一篇|\d+个|新的|个|下|一|新|的|这篇|这张|\s)*(标题|正文|话题标签|标签|话题|封面|图片|配图)/);
  const field = action?.[1] ?? input.match(/封面|图片|配图|话题标签|标签|话题|标题|正文/)?.[0];
  if (field === "标题") return "titles";
  if (field === "正文") return "body";
  if (field === "标签" || field === "话题" || field === "话题标签") return "tags";
  if (field === "封面" || field === "图片" || field === "配图") return "cover";
  if (looksLikeBodyEdit(input)) return "body";
  return null;
}

export function inferTarget(input: string, fallback: EditTarget): EditTarget {
  return explicitTarget(input) ?? fallback;
}

const USE_UPLOADED_COVER =
  /(?:就|直接)?用(?:这[个张幅]|上传的|我(?:刚)?(?:发|传|贴)的?)?(?:图片|图|封面|配图)|(?:这[个张]|上传的)(?:图片|图|封面)(?:直接)?(?:当|作为|设为|用作)封面|直接(?:使用|用这张|当封面)|设为封面|用作封面|当封面用/;
const COVER_REDRAW =
  /生成|重画|重新画|重绘|参考风格|画一张|出一张|改一下|改成|换成|调整|优化|润色|加上|去掉|删掉|背景|配色|风格/;

/** User wants the uploaded picture itself as the cover, not a redraw. */
export function isUseUploadedCoverRequest(input: string): boolean {
  const text = input.replace(/\s+/g, "");
  if (!text || /生成|重画|重新画|重绘|参考风格|画一张|出一张/.test(text)) return false;
  return USE_UPLOADED_COVER.test(text);
}

function wantsCoverRedraw(input: string): boolean {
  return COVER_REDRAW.test(input.replace(/\s+/g, ""));
}

/** Uploaded image should be kept as-is: explicit "use this", or 直接使用 with no redraw request. */
export function shouldAdoptUploadedCover(
  instruction: string,
  mode: "use" | "keep" | "style",
): boolean {
  if (isUseUploadedCoverRequest(instruction)) return true;
  if (mode !== "use") return false;
  const text = instruction.trim();
  if (!text || text === "用上传的图片作为封面") return true;
  return !wantsCoverRedraw(text);
}

// Offsets are the UTF-16 offsets provided by the textarea, not string matches.
export function replaceRange(body: string, range: TextRange | null, text: string) {
  if (!range) return text;
  if (range.start < 0 || range.end > body.length || range.start >= range.end) {
    throw new Error("选区已失效，请重新选择。");
  }
  return body.slice(0, range.start) + text + body.slice(range.end);
}

export function parseTitles(raw: string, limit = 5, fit?: (title: string) => string): string[] {
  const titles = raw.split(/\r?\n/)
    .map((line) => line
      .replace(/^\s*(?:[-*•]|\d+[.、)）:：]|标题\s*\d*\s*[:：])\s*/, "")
      .replace(/^[「『《“"']+|[」』》”"']+$/g, "")
      .trim())
    .map((title) => fit ? fit(title) : title)
    .filter((title) => title && Array.from(title).length <= 20);
  return [...new Set(titles)].slice(0, limit);
}

function bigrams(text: string) {
  const chars = Array.from(text.replace(/[\s\p{P}]/gu, ""));
  const counts = new Map<string, number>();
  for (let i = 0; i < chars.length - 1; i++) {
    const gram = chars[i] + chars[i + 1];
    counts.set(gram, (counts.get(gram) ?? 0) + 1);
  }
  return { counts, total: Math.max(chars.length - 1, 0) };
}

/** Dice coefficient over character bigrams, ignoring whitespace and punctuation. */
export function textSimilarity(a: string, b: string): number {
  const x = bigrams(a);
  const y = bigrams(b);
  if (!x.total || !y.total) return a.trim() === b.trim() ? 1 : 0;
  let shared = 0;
  for (const [gram, count] of x.counts) shared += Math.min(count, y.counts.get(gram) ?? 0);
  return (2 * shared) / (x.total + y.total);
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
