"use client";

import { aiFetch } from "@/lib/ai-fetch";
import { withAuthHeaders } from "@/lib/auth-fetch";
import {
  mergePersonaFromPublished,
  type CreatorPersona,
} from "@/lib/persona";
import type { CalendarPost } from "@/lib/year-calendar";

/** After publish, fold the note's tone and topics back into the persona. */
export async function reflectPersonaFromNotes(
  persona: CreatorPersona,
  posts: CalendarPost[],
): Promise<CreatorPersona | null> {
  const notes = posts
    .filter((post) => post.status === "published")
    .sort((a, b) => (b.publishedAt || "").localeCompare(a.publishedAt || ""))
    .slice(0, 8)
    .map((post) => ({
      title: (
        post.draft?.titles?.[post.draft.titleIndex] ||
        post.draft?.titles?.find((title) => title.trim()) ||
        post.titleHint ||
        ""
      )
        .trim()
        .slice(0, 40),
      excerpt: (post.draft?.body || "").replace(/\s+/g, " ").trim().slice(0, 220),
    }))
    .filter((note) => note.title);
  if (!notes.length) return null;

  const res = await aiFetch("/api/persona-reflect", {
    method: "POST",
    headers: await withAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({
      persona: {
        name: persona.name,
        background: persona.background,
        audience: persona.audience,
        voice: persona.voice,
        trustAnchors: persona.trustAnchors,
        noteTags: persona.noteTags,
      },
      notes,
    }),
  }, { promptLogin: false });
  const data = (await res.json().catch(() => null)) as {
    voice?: string;
    trustAnchors?: string[];
    noteTags?: string[];
  } | null;
  if (!res.ok || !data) return null;
  return mergePersonaFromPublished(persona, data);
}
