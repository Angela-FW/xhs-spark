/** Replace a quote that stops in the middle of a longer saved title. */
export function repairQuotedCuts(text: string, titles: string[]): string {
  if (!text.includes("「")) return text;
  return text.replace(/「([^」]{4,})」/g, (whole, quote: string) => {
    const full = titles.find((title) => title.startsWith(quote) && title.length > quote.length);
    if (!full) return whole;
    const next = full.charAt(quote.length);
    if (!next || /[，。！？、；：｜|\s]/.test(next)) return whole;
    const fitted = phraseWithin(full, 20);
    if (!fitted || fitted === quote) return whole;
    return `「${fitted}」`;
  });
}

/** A calendar title: one short line, never a whole paragraph. */
export function calendarTitle(text: string, max = 20): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return "";
  const chars = Array.from(cleaned);
  if (chars.length <= max && !/[。！？]/.test(cleaned.slice(0, -1))) return cleaned;
  const sentence =
    cleaned
      .split(/[。！？\n]/)
      .map((part) => part.trim())
      .find((part) => part.length >= 2) || cleaned;
  return phraseWithin(sentence, max) || "";
}

/** A clause that fits in `max` characters, ending on a punctuation boundary. */
export function phraseWithin(text: string, max: number): string | null {
  let cleaned = text.replace(/\s+/g, "").replace(/\+/g, "和").trim();
  if (!cleaned || max < 4) return null;
  if (/[：:]/.test(cleaned)) {
    const tail = cleaned.split(/[：:]/).pop()?.replace(/[，,、；;。！？]+$/g, "") || "";
    if (Array.from(tail).length >= 4) cleaned = tail;
  }
  cleaned = cleaned.replace(/[。！？；;]+$/g, "");
  const chars = Array.from(cleaned);
  if (chars.length >= 4 && chars.length <= max) return cleaned;
  if (chars.length < 4) return null;
  const parts = cleaned
    .split(/[，,、]/)
    .map((part) => part.trim())
    .filter((part) => Array.from(part).length >= 2);
  let acc = "";
  for (const part of parts) {
    const next = acc ? `${acc}，${part}` : part;
    if (Array.from(next).length > max) break;
    acc = next;
  }
  return Array.from(acc).length >= 4 ? acc : null;
}
