"use client";

import { withAuthHeaders } from "@/lib/auth-fetch";
import type { CreatorPersona } from "@/lib/persona";
import { plannerFor } from "@/lib/persona-planners";
import type { CalendarPost } from "@/lib/year-calendar";

export type WeekTopicPatch = {
  id: string;
  titleHint: string;
  angle: string;
};

export type EarlierNoteBrief = {
  title: string;
  excerpt: string;
  status: string;
};

/** Ask the text model for the next week's titles, continuing this persona's notes. */
export async function generateWeekTopicsWithAi(input: {
  persona: CreatorPersona;
  posts: CalendarPost[];
  earlier: EarlierNoteBrief[];
  phaseLabel: string;
  phaseFocus: string;
  insights?: { text: string; pillar?: string }[];
}): Promise<WeekTopicPatch[]> {
  const res = await fetch("/api/week-topics", {
    method: "POST",
    headers: await withAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({
      persona: {
        name: input.persona.name,
        age: input.persona.age,
        gender: input.persona.gender,
        stage: input.persona.stage,
        voice: input.persona.voice,
        audience: input.persona.audience,
        background: input.persona.background,
        contentMix: input.persona.contentMix,
        trustAnchors: input.persona.trustAnchors.slice(0, 12),
        noteTags: input.persona.noteTags.slice(0, 12),
      },
      phaseLabel: input.phaseLabel,
      phaseFocus: input.phaseFocus,
      planningPrompt: plannerFor(input.persona).prompt,
      earlier: input.earlier.slice(0, 12),
      insights: (input.insights ?? [])
        .map((item) => ({
          text: item.text.trim().slice(0, 240),
          pillar: item.pillar || "",
        }))
        .filter((item) => item.text)
        .slice(0, 8),
      posts: input.posts.map((post) => ({
        id: post.id,
        pillar: post.pillar,
        format: post.format,
        phase: post.phase,
        lane: post.lane,
        titleHint: post.titleHint,
      })),
      usedTitles: input.earlier.map((note) => note.title).filter(Boolean),
    }),
  });

  const data = (await res.json().catch(() => null)) as {
    topics?: WeekTopicPatch[];
    error?: string;
  } | null;

  if (!res.ok || !data?.topics?.length) {
    throw new Error(data?.error || `选题生成失败（${res.status}）`);
  }

  return data.topics.filter((topic) => topic.id && topic.titleHint && topic.angle);
}
