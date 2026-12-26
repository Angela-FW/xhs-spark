import { seriesCoverPost } from "./collection-series";
import { composeTypographicCover, extractCoverTextRequest, fitCoverToNoteSize, overlayCoverText, parseCoverBrief, shouldUseLocalTypographicCover } from "./cover-compose";
import { editCoverFromFile, generateCoverFromSeries, generateCoverImage } from "./cover-image";
import { loadCoverKeys, toCoverCredentials } from "./cover-keys";
import { loadCoverImageUrl, readCoverBlob } from "./cover-persist";
import { collectDiaryCoverFacts, composeDiarySeriesCover } from "./diary-cover";
import { coverSeriesKind, RESTART_SERIES_PLATE } from "./restart-cover";
import type { AppState } from "./store";
import type { CalendarPost } from "./year-calendar";

export function coverMethod(post: CalendarPost, state: AppState, title: string, prompt: string) {
  const collection = state.collections.find((item) => item.id === post.collectionId);
  const kind = coverSeriesKind(post, title, collection?.name, prompt);
  if (kind === "diary") return kind;
  if (shouldUseLocalTypographicCover(prompt)) return "typography";
  return kind;
}

/**
 * Newest cover from another collection, so a series without covers still matches the account's look.
 * Diary covers are typeset cards, not a look to borrow.
 */
async function otherSeriesLook(post: CalendarPost, state: AppState): Promise<Blob | null> {
  const candidates = state.posts
    .filter((item) => {
      if (item.id === post.id || !item.collectionId || item.collectionId === post.collectionId) return false;
      if (!item.draft?.hasCover) return false;
      const name = state.collections.find((c) => c.id === item.collectionId)?.name;
      const title = item.draft.titles?.[item.draft.titleIndex ?? 0] || item.titleHint;
      return coverSeriesKind(item, title, name, item.draft.coverPrompt ?? "") !== "diary";
    })
    .sort((a, b) => (b.draft?.coverUpdatedAt ?? "").localeCompare(a.draft?.coverUpdatedAt ?? ""));
  for (const item of candidates.slice(0, 3)) {
    const url = await loadCoverImageUrl(item.id).catch(() => null);
    if (url) return consumeUrl(url);
  }
  return null;
}

async function consumeUrl(url: string) {
  try {
    return await readCoverBlob(url);
  } finally {
    if (url.startsWith("blob:")) URL.revokeObjectURL(url);
  }
}

/** Fit an uploaded picture to the note cover size. Does not call the image model. */
export async function coverFromUploadedImage(blob: Blob, signal: AbortSignal): Promise<Blob> {
  signal.throwIfAborted();
  const sourceUrl = URL.createObjectURL(blob);
  const fittedUrl = await fitCoverToNoteSize(sourceUrl);
  try {
    signal.throwIfAborted();
    return await readCoverBlob(fittedUrl);
  } finally {
    if (fittedUrl.startsWith("blob:")) URL.revokeObjectURL(fittedUrl);
  }
}

/** Produce an uncommitted preview. The editor alone may persist it on acceptance. */
export async function renderEditorCover(input: {
  post: CalendarPost;
  state: AppState;
  title: string;
  body: string;
  extra: string;
  prompt: string;
  reference?: Blob;
  /** Set when the user supplied the reference themselves; it then overrides series/typography routing. */
  referenceMode?: "keep" | "style";
  signal: AbortSignal;
}) {
  const { post, state, title, body, extra, prompt, reference, referenceMode, signal } = input;
  const method = reference && referenceMode ? "free" : coverMethod(post, state, title, prompt);
  if (method === "diary") {
    const facts = collectDiaryCoverFacts({
      post, posts: state.posts, persona: state.persona, title, body, extra,
      coverPrompt: prompt
        .replace(/新增面试|新增面邀/g, "面试新增")
        .replace(/(沟通|已面|交换简历|面试新增)\s*(?:改为|改成|调整为|换成)\s*/g, "$1："),
    });
    const made = await composeDiarySeriesCover(facts);
    if (made.url.startsWith("blob:")) URL.revokeObjectURL(made.url);
    return made.blob;
  }
  if (method === "typography") {
    return consumeUrl(await composeTypographicCover(parseCoverBrief(prompt)));
  }

  const options = {
    seed: Date.now() % 100000, title, noteBody: body, userPrompt: prompt,
    persona: state.persona, credentials: toCoverCredentials(loadCoverKeys()), signal,
  };
  let url: string;
  if (reference) {
    const file = new File([reference], "cover.jpg", { type: reference.type });
    url = await editCoverFromFile(post, file, { ...options, prompt, mode: referenceMode });
  } else {
    let series: Blob | null = null;
    if (method === "restart") {
      const res = await fetch(RESTART_SERIES_PLATE, { signal });
      if (!res.ok) throw new Error("未能加载系列底图，请重试。");
      series = await res.blob();
    } else {
      const own = seriesCoverPost(post, state.posts);
      const source = own && await loadCoverImageUrl(own.id);
      if (source) series = await consumeUrl(source);
    }
    const look = series ? null : await otherSeriesLook(post, state);
    signal.throwIfAborted();
    url = series
      ? await generateCoverFromSeries(post, series, options)
      : look
        ? await editCoverFromFile(post, new File([look], "series-look.jpg", { type: look.type || "image/jpeg" }), {
            ...options, prompt, mode: "style",
          })
        : await generateCoverImage(post, options);
  }
  const { lines } = extractCoverTextRequest(prompt, title);
  try {
    if (lines.length) {
      const composed = await overlayCoverText(url, lines);
      if (composed !== url) return await consumeUrl(composed);
    }
    return await readCoverBlob(url);
  } finally {
    if (url.startsWith("blob:")) URL.revokeObjectURL(url);
  }
}
