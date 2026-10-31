import type { CalendarPost } from "@/lib/year-calendar";

export type SeriesNote = {
  title: string;
  excerpt: string;
};

/** Earlier notes in the same collection, oldest first. */
export type CollectionSeriesContext = {
  name: string;
  earlier: SeriesNote[];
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

/**
 * Notes already placed earlier in this collection.
 * Later notes are ignored so a new installment continues forward.
 */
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
  const earlier = posts
    .filter(
      (item) =>
        item.id !== post.id &&
        item.collectionId === post.collectionId &&
        isBefore(post, item),
    )
    .sort((a, b) => a.week - b.week || a.indexInWeek - b.indexInWeek)
    .map((item) => ({
      title: clip(noteTitle(item), MAX_TITLE),
      excerpt: clip(noteExcerpt(item), MAX_EXCERPT),
    }))
    .filter((item) => item.title || item.excerpt)
    .slice(-MAX_EARLIER);
  if (!earlier.length) return null;
  return { name: clip(name, 12).replace(/…$/, ""), earlier };
}

export function sanitizeSeriesContext(raw: unknown): CollectionSeriesContext | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as { name?: unknown; earlier?: unknown };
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
  return { name, earlier };
}
