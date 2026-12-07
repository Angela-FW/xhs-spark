import type { CalendarPost } from "@/lib/year-calendar";

export type SeriesNote = {
  title: string;
  excerpt: string;
};

/** Earlier notes in the same collection, oldest first. */
export type CollectionSeriesContext = {
  name: string;
  earlier: SeriesNote[];
  /** Section titles taken from earlier 求职日记 notes, in reading order. */
  sections?: string[];
  /** Still-open 岗位 lines from the latest earlier diary, for continuity. */
  openRoles?: string[];
};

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

export function diaryHeadings(body: string): string[] {
  const out: string[] = [];
  for (const raw of body.split(/\n/)) {
    const heading = normalizeHeading(raw);
    if (!heading || out.includes(heading)) continue;
    out.push(heading);
  }
  return out;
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

export function earlierNotesInCollection(
  post: CalendarPost,
  posts: CalendarPost[],
  collections: { id: string; name: string }[],
): CollectionSeriesContext | null {
  if (!post.collectionId) return null;
  const name = collections
    .find((item) => item.id === post.collectionId)
    ?.name?.trim();
  if (!name) return null;
  const earlierPosts = posts
    .filter(
      (item) =>
        item.id !== post.id &&
        item.collectionId === post.collectionId &&
        isBefore(post, item),
    )
    .sort((a, b) => a.week - b.week || a.indexInWeek - b.indexInWeek);
  const earlier = earlierPosts
    .map((item) => ({
      title: clip(noteTitle(item), MAX_TITLE),
      excerpt: clip(noteExcerpt(item), MAX_EXCERPT),
    }))
    .filter((item) => item.title || item.excerpt)
    .slice(-MAX_EARLIER);
  if (!earlier.length) return null;
  const seriesName = clip(name, 12).replace(/…$/, "");
  const outline =
    seriesName === "求职日记" || isDiarySeriesPost(post)
      ? diaryOutline(earlierPosts)
      : { sections: [], openRoles: [] };
  return {
    name: seriesName,
    earlier,
    ...(outline.sections.length ? { sections: outline.sections } : {}),
    ...(outline.openRoles.length ? { openRoles: outline.openRoles } : {}),
  };
}

export function sanitizeSeriesContext(raw: unknown): CollectionSeriesContext | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as {
    name?: unknown;
    earlier?: unknown;
    sections?: unknown;
    openRoles?: unknown;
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
  if (!earlier.length) return null;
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
  return {
    name,
    earlier,
    ...(sections.length ? { sections } : {}),
    ...(openRoles.length ? { openRoles } : {}),
  };
}
