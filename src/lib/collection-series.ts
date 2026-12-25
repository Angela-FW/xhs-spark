import type { CalendarPost } from "@/lib/year-calendar";

export type SeriesNote = {
  title: string;
  excerpt: string;
};

/** Earlier notes in the same collection, oldest first. */
export type CollectionSeriesContext = {
  name: string;
  earlier: SeriesNote[];
  /** Section titles this installment must reuse, in reading order. */
  sections?: string[];
  /** Still-open 岗位 lines from the latest earlier diary, for continuity. */
  openRoles?: string[];
  /** diary keeps 岗位 rules; outline reuses headings for any other series. */
  kind?: "diary" | "outline";
};

/** Used when a 求职日记 series has no earlier headings yet. */
export const DIARY_NOTE_SECTIONS = [
  "求职进度整理如下（历史已挂的就不再更新了）",
  "本周最新动向汇报",
  "求职打怪",
  "第二曲线",
  "成果",
  "我的生活",
];

/** Used when a 重启笔记 series has no earlier headings yet. */
export const RESTART_NOTE_SECTIONS = ["今天", "正在做的事", "一个具体变化", "生活"];

const MAX_EARLIER = 3;
const MAX_TITLE = 40;
const MAX_EXCERPT = 180;

function clip(value: string, max: number): string {
  const text = value.replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max)}…`;
}

function noteTitle(post: CalendarPost): string {
  const titles = post.draft?.titles ?? [];
  const chosen = titles[post.draft?.titleIndex ?? 0]?.trim();
  return chosen || titles.find((title) => title.trim()) || post.titleHint || "";
}

function noteExcerpt(post: CalendarPost): string {
  const body = post.draft?.body?.trim();
  if (body) return body;
  return post.angle?.trim() || "";
}

function isBefore(post: CalendarPost, other: CalendarPost): boolean {
  return (
    other.week < post.week ||
    (other.week === post.week && other.indexInWeek < post.indexInWeek)
  );
}

export function isDiarySeriesPost(post: CalendarPost): boolean {
  if (post.lane === "求职日记") return true;
  return /^求职第?\d+天/.test((post.titleHint || "").replace(/\s/g, ""));
}

function normalizeHeading(line: string): string | null {
  const text = line.trim();
  if (!text || text.length > 32) return null;
  if (/^岗位\d/.test(text) || /^[#\d]/.test(text)) return null;
  if (/^求职进度/.test(text)) return "求职进度整理如下（历史已挂的就不再更新了）";
  if (/^本周最新/.test(text)) return "本周最新动向汇报";
  if (/^求职打怪/.test(text)) return "求职打怪";
  if (/^第二曲线/.test(text)) return "第二曲线";
  if (/^成果[:：]?$/.test(text)) return "成果";
  if (/^我的生活/.test(text)) return "我的生活";
  if (/生活占了大头|生活这一趴|除了找工作/.test(text)) return "我的生活";
  if (/^[^。！？]{2,16}[:：]$/.test(text) && !/详情|岗位/.test(text)) {
    return text.replace(/[:：]$/, "");
  }
  return null;
}

function explicitHeading(line: string): string | null {
  const diary = normalizeHeading(line);
  if (diary) return diary;
  const text = line.trim();
  if (!text || text.length > 18 || /[。！？]/.test(text)) return null;
  const bracket = text.match(/^【([^】]{2,14})】$/);
  if (bracket) return bracket[1];
  const markdown = text.match(/^#{1,3}\s*(.{2,16})$/);
  if (markdown && !/[。！？]/.test(markdown[1])) return markdown[1].trim();
  return null;
}

export function diaryHeadings(body: string): string[] {
  return headingsIn(body, normalizeHeading);
}

/** Section titles in any series note: diary labels, 【】, markdown, or a short label line. */
export function seriesHeadings(body: string): string[] {
  return headingsIn(body, explicitHeading);
}

function headingsIn(
  body: string,
  read: (line: string) => string | null,
): string[] {
  const out: string[] = [];
  for (const raw of body.split(/\n/)) {
    const heading = read(raw);
    if (!heading || out.includes(heading)) continue;
    out.push(heading);
  }
  return out;
}

function latestHeadings(posts: CalendarPost[]): string[] {
  const recent = [...posts].sort(
    (a, b) => b.week - a.week || b.indexInWeek - a.indexInWeek,
  );
  for (const item of recent) {
    const heads = seriesHeadings(item.draft?.body || "");
    if (heads.length >= 2) return heads;
  }
  return [];
}

function isRestartLane(post: CalendarPost, seriesName: string): boolean {
  if (isDiarySeriesPost(post) || /求职/.test(seriesName)) return false;
  if (post.lane === "重启笔记") return true;
  if (/重启笔记|离职重启|重启系列/.test(seriesName)) return true;
  return /重启第?\d+天/.test((post.titleHint || "").replace(/\s/g, ""));
}

function roleLines(body: string): string[] {
  return body
    .split(/\n/)
    .map((line) => line.trim())
    .filter((line) => /^岗位\d/.test(line))
    .map((line) => clip(line, 80))
    .slice(0, 8);
}

function diaryOutline(earlierPosts: CalendarPost[]): {
  sections: string[];
  openRoles: string[];
} {
  const recent = [...earlierPosts].sort(
    (a, b) => b.week - a.week || b.indexInWeek - a.indexInWeek,
  );
  let sections: string[] = [];
  let openRoles: string[] = [];
  for (const item of recent) {
    const body = item.draft?.body || "";
    if (!sections.length) {
      const heads = diaryHeadings(body);
      if (heads.length >= 3) sections = heads;
    }
    if (!openRoles.length) {
      const roles = roleLines(body);
      if (roles.length) openRoles = roles;
    }
    if (sections.length && openRoles.length) break;
  }
  return { sections, openRoles };
}

/**
 * Notes already placed earlier in this collection.
 * Later notes are ignored so a new installment continues forward.
 */
/**
 * First cover already in this series.
 * Later notes should img2img from this original, not from the previous Kolors result.
 */
export function firstSeriesCoverPost(
  post: CalendarPost,
  posts: CalendarPost[],
): CalendarPost | null {
  if (!post.collectionId) return null;
  const earlier = posts
    .filter(
      (item) =>
        item.id !== post.id &&
        item.collectionId === post.collectionId &&
        item.draft?.hasCover &&
        isBefore(post, item),
    )
    .sort((a, b) => a.week - b.week || a.indexInWeek - b.indexInWeek);
  return earlier[0] ?? null;
}

/** This collection's style source: the first earlier cover, else its earliest cover anywhere. */
export function seriesCoverPost(
  post: CalendarPost,
  posts: CalendarPost[],
): CalendarPost | null {
  if (!post.collectionId) return null;
  return firstSeriesCoverPost(post, posts) ?? posts
    .filter(
      (item) =>
        item.id !== post.id &&
        item.collectionId === post.collectionId &&
        item.draft?.hasCover,
    )
    .sort((a, b) => a.week - b.week || a.indexInWeek - b.indexInWeek)[0] ?? null;
}

/** Closest earlier note in this collection that already has a cover. */
export function latestEarlierCoverPost(
  post: CalendarPost,
  posts: CalendarPost[],
): CalendarPost | null {
  if (!post.collectionId) return null;
  const earlier = posts
    .filter(
      (item) =>
        item.id !== post.id &&
        item.collectionId === post.collectionId &&
        item.draft?.hasCover &&
        isBefore(post, item),
    )
    .sort((a, b) => b.week - a.week || b.indexInWeek - a.indexInWeek);
  return earlier[0] ?? null;
}

function seriesFromPosts(
  post: CalendarPost,
  seriesName: string,
  earlierPosts: CalendarPost[],
): CollectionSeriesContext | null {
  const earlier = earlierPosts
    .map((item) => ({
      title: clip(noteTitle(item), MAX_TITLE),
      excerpt: clip(noteExcerpt(item), MAX_EXCERPT),
    }))
    .filter((item) => item.title || item.excerpt)
    .slice(-MAX_EARLIER);
  const name = clip(seriesName, 12).replace(/…$/, "");
  const diary = name === "求职日记" || isDiarySeriesPost(post);
  const restart = isRestartLane(post, name);
  const found = diary
    ? diaryOutline(earlierPosts)
    : { sections: latestHeadings(earlierPosts), openRoles: [] as string[] };
  const sections = found.sections.length
    ? found.sections
    : diary
      ? DIARY_NOTE_SECTIONS
      : restart
        ? RESTART_NOTE_SECTIONS
        : [];
  if (!earlier.length && !sections.length) return null;
  const kind = diary ? "diary" : sections.length ? "outline" : undefined;
  return {
    name,
    earlier,
    ...(sections.length ? { sections } : {}),
    ...(found.openRoles.length ? { openRoles: found.openRoles } : {}),
    ...(kind ? { kind } : {}),
  };
}

export function earlierNotesInCollection(
  post: CalendarPost,
  posts: CalendarPost[],
  collections: { id: string; name: string }[],
): CollectionSeriesContext | null {
  const earlierThanThis = (item: CalendarPost) =>
    item.id !== post.id && isBefore(post, item);

  if (post.collectionId) {
    const name = collections
      .find((item) => item.id === post.collectionId)
      ?.name?.trim();
    if (!name) return null;
    const earlierPosts = posts
      .filter((item) => earlierThanThis(item) && item.collectionId === post.collectionId)
      .sort((a, b) => a.week - b.week || a.indexInWeek - b.indexInWeek);
    return seriesFromPosts(post, name, earlierPosts);
  }

  const laneSeries =
    post.lane === "求职日记" || isDiarySeriesPost(post)
      ? "求职日记"
      : post.lane === "重启笔记"
        ? "重启笔记"
        : "";
  if (!laneSeries) return null;
  const earlierPosts = posts
    .filter((item) => {
      if (!earlierThanThis(item)) return false;
      if (laneSeries === "求职日记") return isDiarySeriesPost(item) || item.lane === "求职日记";
      return item.lane === "重启笔记";
    })
    .sort((a, b) => a.week - b.week || a.indexInWeek - b.indexInWeek);
  return seriesFromPosts(post, laneSeries, earlierPosts);
}

export function sanitizeSeriesContext(raw: unknown): CollectionSeriesContext | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as {
    name?: unknown;
    earlier?: unknown;
    sections?: unknown;
    openRoles?: unknown;
    kind?: unknown;
  };
  const name = clip(String(rec.name ?? ""), 12).replace(/…$/, "");
  if (!name || !Array.isArray(rec.earlier)) return null;
  const earlier: SeriesNote[] = [];
  for (const item of rec.earlier) {
    if (!item || typeof item !== "object") continue;
    const row = item as { title?: unknown; excerpt?: unknown };
    const title = clip(String(row.title ?? ""), MAX_TITLE);
    const excerpt = clip(String(row.excerpt ?? ""), MAX_EXCERPT);
    if (!title && !excerpt) continue;
    earlier.push({ title, excerpt });
    if (earlier.length >= MAX_EARLIER) break;
  }
  const sections = Array.isArray(rec.sections)
    ? rec.sections
        .map((item) => clip(String(item ?? ""), 40))
        .filter(Boolean)
        .slice(0, 8)
    : [];
  const openRoles = Array.isArray(rec.openRoles)
    ? rec.openRoles
        .map((item) => clip(String(item ?? ""), 80))
        .filter(Boolean)
        .slice(0, 8)
    : [];
  if (!earlier.length && !sections.length) return null;
  const kind = rec.kind === "diary" || rec.kind === "outline" ? rec.kind : undefined;
  return {
    name,
    earlier,
    ...(sections.length ? { sections } : {}),
    ...(openRoles.length ? { openRoles } : {}),
    ...(kind ? { kind } : {}),
  };
}
