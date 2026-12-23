import { firstSeriesCoverPost } from "./collection-series";
import { composeTypographicCover, extractCoverTextRequest, overlayCoverText, parseCoverBrief, shouldUseLocalTypographicCover } from "./cover-compose";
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

async function consumeUrl(url: string) {
  try {
    return await readCoverBlob(url);
  } finally {
    if (url.startsWith("blob:")) URL.revokeObjectURL(url);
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
  signal: AbortSignal;
}) {
  const { post, state, title, body, extra, prompt, reference, signal } = input;
  const method = coverMethod(post, state, title, prompt);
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
    url = await editCoverFromFile(post, file, { ...options, prompt });
  } else {
    let series: Blob | null = null;
    if (method === "restart") {
      const res = await fetch(RESTART_SERIES_PLATE, { signal });
      if (!res.ok) throw new Error("未能加载系列底图，请重试。");
      series = await res.blob();
    } else {
      const first = firstSeriesCoverPost(post, state.posts);
      const source = first && await loadCoverImageUrl(first.id);
      if (source) series = await consumeUrl(source);
    }
    signal.throwIfAborted();
    url = series
      ? await generateCoverFromSeries(post, series, options)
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
