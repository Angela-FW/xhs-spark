import { isDiarySeriesPost } from "./collection-series";
import { diaryDayInText, diaryTitle, maxDiaryDay, overallUpdateDays, updateSpacing } from "./persona-planners";
import { phraseWithin, repairQuotedCuts } from "./phrase";
import {
  postDraftHasUserInputs,
  type CalendarPost,
  type PostMaterial,
  type YearCalendar,
} from "./year-calendar";
import {
  addDays,
  assignWeekMondays,
  buildWeekPosts,
  coveredThemesFromPosts,
  themeCollides,
  themeKey,
  buildYearCalendar,
  mondayOfContainingWeek,
  mondayOnOrAfter,
  diffCalendarDays,
  todayLocal,
  uniqueCalendarPostId,
  weekNumberForDate,
  weekStartForWeek,
} from "./year-calendar";
import {
  DEFAULT_PERSONA,
  MAX_SAVED_PERSONAS,
  MAX_CUSTOM_PERSONAS,
  PERSONA_PRESETS,
  clonePersona,
  customPersonaCount,
  defaultCalendarStart,
  ensurePersonaTopicSeeds,
  getPreset,
  normalizePersona,
  phaseForWeek,
  type CreatorPersona,
  type PillarId,
  type PresetId,
  type SavedPersonaSlot,
} from "./persona";

export type InsightCard = {
  id: string;
  raw: string;
  summary: string;
  polished: string;
  pillar: PillarId;
  createdAt: string;
  assignedPostIds: string[];
  desensitizeNote?: string;
};

export type FeedbackEntry = {
  id: string;
  postId: string;
  createdAt: string;
  reads?: number;
  likes?: number;
  collects?: number;
  comments?: number;
  followers?: number;
  vibe: "strong" | "ok" | "flop";
  commentQuotes: string;
  wantMore: string;
  wantLess: string;
};

export type PillarWeights = Record<PillarId, number>;

export type CalibrationSnapshot = {
  id: string;
  createdAt: string;
  source: "feedback" | "dialogue";
  summary: string;
  weightsBefore: PillarWeights;
  weightsAfter: PillarWeights;
  changedPostIds: string[];
  postsBefore: Pick<
    CalendarPost,
    "id" | "titleHint" | "angle" | "pillar" | "format"
  >[];
};

export type PendingCalibration = {
  id: string;
  source: "feedback" | "dialogue";
  summary: string;
  weightsAfter: PillarWeights;
  patch: {
    postId: string;
    titleHint?: string;
    angle?: string;
    pillar?: PillarId;
    format?: CalendarPost["format"];
  }[];
  postsPerWeekPatch?: { week: number; postsPerWeek: number }[];
};

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  createdAt: string;
  pendingId?: string;
};

/** A named series of notes: one note, one collection. */
export type NoteCollection = {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
};

export const MAX_NOTE_COLLECTIONS = 30;
export const MAX_COLLECTION_NAME_LENGTH = 12;
const MAX_DELETED_COLLECTION_IDS = 200;

/** One persona + its isolated notes / calendar / soft data. */
export type PersonaWorkspace = {
  id: string;
  label: string;
  persona: CreatorPersona;
  updatedAt: string;
  calendarStart: string;
  scheduleAsOf: string;
  posts: CalendarPost[];
  weekMeta: { week: number; postsPerWeek: number }[];
  insights: InsightCard[];
  /** Tombstones so cloud merge does not resurrect deleted inspirations. */
  deletedInsightIds: string[];
  /** Tombstones so cloud merge does not resurrect deleted notes, including drafts. */
  deletedPostIds: string[];
  collections: NoteCollection[];
  /** Tombstones so cloud merge does not resurrect deleted collections. */
  deletedCollectionIds: string[];
  selectedPostId: string | null;
  feedback: FeedbackEntry[];
  weights: PillarWeights;
  pending: PendingCalibration | null;
  snapshots: CalibrationSnapshot[];
  chat: ChatMessage[];
};

export type AppState = {
  version: 4;
  /** null → show launch-direction onboarding */
  activeWorkspaceId: string | null;
  workspaces: PersonaWorkspace[];
  /** Active workspace mirror (kept for existing UI). */
  persona: CreatorPersona;
  calendarStart: string;
  scheduleAsOf: string;
  posts: CalendarPost[];
  weekMeta: { week: number; postsPerWeek: number }[];
  insights: InsightCard[];
  /** Tombstones so cloud merge does not resurrect deleted inspirations. */
  deletedInsightIds: string[];
  /** Tombstones so cloud merge does not resurrect deleted notes, including drafts. */
  deletedPostIds: string[];
  collections: NoteCollection[];
  /** Tombstones so cloud merge does not resurrect deleted collections. */
  deletedCollectionIds: string[];
  feedback: FeedbackEntry[];
  weights: PillarWeights;
  pending: PendingCalibration | null;
  snapshots: CalibrationSnapshot[];
  chat: ChatMessage[];
  selectedPostId: string | null;
};

const MAX_DELETED_INSIGHT_IDS = 500;
const MAX_DELETED_POST_IDS = 500;

export function rememberDeletedPostId(
  deletedPostIds: string[] | undefined,
  postId: string,
): string[] {
  const next = [
    postId,
    ...(deletedPostIds ?? []).filter((id) => id !== postId),
  ];
  return next.slice(0, MAX_DELETED_POST_IDS);
}

export function normalizeDeletedPostIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.map(String).filter(Boolean).slice(0, MAX_DELETED_POST_IDS);
}

export function withoutDeletedPosts(
  posts: CalendarPost[],
  deletedPostIds: string[] | undefined,
): CalendarPost[] {
  const deleted = new Set(deletedPostIds ?? []);
  if (!deleted.size) return posts;
  return posts.filter((post) => !deleted.has(post.id));
}

export function rememberDeletedCollectionId(
  deletedCollectionIds: string[] | undefined,
  collectionId: string,
): string[] {
  const next = [
    collectionId,
    ...(deletedCollectionIds ?? []).filter((id) => id !== collectionId),
  ];
  return next.slice(0, MAX_DELETED_COLLECTION_IDS);
}

export function normalizeDeletedCollectionIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const id = String(item ?? "").trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= MAX_DELETED_COLLECTION_IDS) break;
  }
  return out;
}

export function clipCollectionName(name: string): string {
  return [...name.trim()].slice(0, MAX_COLLECTION_NAME_LENGTH).join("");
}

export function normalizeNoteCollections(
  raw: unknown,
  deleted: Set<string>,
): NoteCollection[] {
  if (!Array.isArray(raw)) return [];
  const out: NoteCollection[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const id = String(rec.id ?? "").trim();
    const name = clipCollectionName(String(rec.name ?? ""));
    if (!id || !name || deleted.has(id) || seen.has(id)) continue;
    seen.add(id);
    const createdAt = String(rec.createdAt || new Date().toISOString());
    out.push({
      id,
      name,
      createdAt,
      updatedAt: String(rec.updatedAt || createdAt),
    });
    if (out.length >= MAX_NOTE_COLLECTIONS) break;
  }
  return out.sort(
    (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  );
}

function sanitizePostCollection(
  post: CalendarPost,
  live: Set<string>,
): CalendarPost {
  if (!post.collectionId || live.has(post.collectionId)) return post;
  return { ...post, collectionId: undefined };
}

function readWorkspaceCollections(raw: {
  collections?: unknown;
  deletedCollectionIds?: unknown;
  posts: CalendarPost[];
}): {
  collections: NoteCollection[];
  deletedCollectionIds: string[];
  posts: CalendarPost[];
} {
  const deletedCollectionIds = normalizeDeletedCollectionIds(
    raw.deletedCollectionIds,
  );
  const collections = normalizeNoteCollections(
    raw.collections,
    new Set(deletedCollectionIds),
  );
  const live = new Set(collections.map((c) => c.id));
  return {
    collections,
    deletedCollectionIds,
    posts: raw.posts.map((post) => sanitizePostCollection(post, live)),
  };
}

function collectionNameError(
  collections: NoteCollection[],
  name: string,
  ignoreId?: string,
): string | null {
  const trimmed = clipCollectionName(name);
  if (!trimmed) return "请填写合集名称";
  if ([...name.trim()].length > MAX_COLLECTION_NAME_LENGTH) {
    return `合集名称最多 ${MAX_COLLECTION_NAME_LENGTH} 个字`;
  }
  if (collections.some((c) => c.id !== ignoreId && c.name === trimmed)) {
    return "已有同名合集";
  }
  return null;
}

export function createNoteCollection(
  state: AppState,
  name: string,
): { state: AppState; id?: string; error?: string } {
  const collections = state.collections ?? [];
  const error = collectionNameError(collections, name);
  if (error) return { state, error };
  if (collections.length >= MAX_NOTE_COLLECTIONS) {
    return { state, error: `合集最多 ${MAX_NOTE_COLLECTIONS} 个，请先删除一个` };
  }
  const now = new Date().toISOString();
  const id = `col-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  return {
    state: {
      ...state,
      collections: [
        ...collections,
        { id, name: clipCollectionName(name), createdAt: now, updatedAt: now },
      ],
    },
    id,
  };
}

export function renameNoteCollection(
  state: AppState,
  id: string,
  name: string,
): { state: AppState; error?: string } {
  const collections = state.collections ?? [];
  const current = collections.find((c) => c.id === id);
  if (!current) return { state, error: "找不到这个合集" };
  const error = collectionNameError(collections, name, id);
  if (error) return { state, error };
  const trimmed = clipCollectionName(name);
  if (trimmed === current.name) return { state };
  const now = new Date().toISOString();
  return {
    state: {
      ...state,
      collections: collections.map((c) =>
        c.id === id ? { ...c, name: trimmed, updatedAt: now } : c,
      ),
    },
  };
}

export function deleteNoteCollection(state: AppState, id: string): AppState {
  if (!(state.collections ?? []).some((c) => c.id === id)) return state;
  const now = new Date().toISOString();
  return {
    ...state,
    collections: state.collections.filter((c) => c.id !== id),
    deletedCollectionIds: rememberDeletedCollectionId(
      state.deletedCollectionIds,
      id,
    ),
    posts: state.posts.map((post) =>
      post.collectionId === id
        ? { ...post, collectionId: undefined, collectionSetAt: now }
        : post,
    ),
  };
}

/** Put a note in one collection, or pass null to take it out. */
export function assignPostCollection(
  state: AppState,
  postId: string,
  collectionId: string | null,
): AppState {
  const post = state.posts.find((p) => p.id === postId);
  if (!post) return state;
  if (
    collectionId &&
    !(state.collections ?? []).some((c) => c.id === collectionId)
  ) {
    return state;
  }
  if ((post.collectionId ?? null) === collectionId) return state;
  return updatePost(state, postId, {
    collectionId: collectionId || undefined,
    collectionSetAt: new Date().toISOString(),
  });
}

function withDiaryCollection(
  posts: CalendarPost[],
  collections: NoteCollection[],
): { posts: CalendarPost[]; collections: NoteCollection[] } | null {
  const targets = posts.filter(
    (post) => isDiarySeriesPost(post) && !post.collectionId && !post.collectionSetAt,
  );
  if (!targets.length) return null;
  let nextCollections = collections;
  let series = nextCollections.find((item) => item.name === "求职日记");
  if (!series) {
    if (nextCollections.length >= MAX_NOTE_COLLECTIONS) return null;
    const now = new Date().toISOString();
    series = {
      id: `col-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: "求职日记",
      createdAt: now,
      updatedAt: now,
    };
    nextCollections = [...nextCollections, series];
  }
  const ids = new Set(targets.map((post) => post.id));
  const now = new Date().toISOString();
  return {
    collections: nextCollections,
    posts: posts.map((post) =>
      ids.has(post.id)
        ? { ...post, collectionId: series.id, collectionSetAt: now }
        : post,
    ),
  };
}

/** Put unassigned 求职日记 notes into the 求职日记 collection. Explicit choices stay. */
export function assignDiarySeries(state: AppState): AppState {
  const mirror = withDiaryCollection(state.posts, state.collections ?? []);
  let next = state;
  if (mirror) {
    next = syncActiveWorkspace({
      ...state,
      posts: mirror.posts,
      collections: mirror.collections,
    });
  }
  let otherChanged = false;
  const workspaces = next.workspaces.map((ws) => {
    if (ws.id === next.activeWorkspaceId) return ws;
    const patched = withDiaryCollection(ws.posts, ws.collections ?? []);
    if (!patched) return ws;
    otherChanged = true;
    return { ...ws, posts: patched.posts, collections: patched.collections };
  });
  if (!mirror && !otherChanged) return state;
  if (!otherChanged) return next;
  return { ...next, workspaces };
}

/** Remember a deleted insight id (capped) so sync will not bring it back. */
export function rememberDeletedInsightId(
  deletedInsightIds: string[] | undefined,
  insightId: string,
): string[] {
  const next = [
    insightId,
    ...(deletedInsightIds ?? []).filter((id) => id !== insightId),
  ];
  return next.slice(0, MAX_DELETED_INSIGHT_IDS);
}

/** How many weeks to generate when starting / resetting a persona path. */
export const INITIAL_PLAN_WEEKS = 4;

const STORAGE_KEY = "restart-life-planner-v3";
const BACKUP_KEY = "restart-life-planner-last-good-v1";
const LEGACY_KEYS = ["restart-life-planner-v2", "restart-life-planner-v1"];

/** Latest planner snapshot, including saves that have not re-rendered yet. */
let livePlannerState: AppState | null = null;

export function publishLivePlannerState(state: AppState) {
  livePlannerState = state;
}

export function readLivePlannerState(): AppState | null {
  return livePlannerState;
}

/** Safari / another tab wiped localStorage while this tab still had notes. */
export const PLANNER_STORAGE_CLEARED_EVENT = "restart-planner-storage-cleared";

export const DEFAULT_WEIGHTS: PillarWeights = {
  restart: 1,
  "age-edu": 1,
  resume: 1.2,
  interview: 1,
  rejection: 0.9,
  choice: 0.8,
  life: 1.1,
};

function welcomeChat(persona: CreatorPersona): ChatMessage {
  const mixHint =
    persona.contentMix === "life"
      ? "先破冰认识你，再给可带走的具体方法"
      : persona.contentMix === "career"
        ? "用真实职场日常建立信任，再谈方法"
        : "第一个月慢热建立信任，再穿插干货与生活";
  return {
    id: "welcome",
    role: "assistant",
    text: `你好，当前人设是「${persona.name}」。${mixHint}。未来 ${INITIAL_PLAN_WEEKS} 周路线已排好，可往后翻继续生成。`,
    createdAt: new Date().toISOString(),
  };
}

function newWorkspaceId() {
  return `ws-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function emptyActiveMirror(persona: CreatorPersona = DEFAULT_PERSONA): Omit<
  AppState,
  "version" | "activeWorkspaceId" | "workspaces"
> {
  const p = ensurePersonaTopicSeeds(clonePersona(persona));
  const today = todayLocal();
  return {
    persona: p,
    calendarStart: defaultCalendarStart(),
    scheduleAsOf: today,
    posts: [],
    weekMeta: [],
    insights: [],
    deletedInsightIds: [],
    deletedPostIds: [],
    collections: [],
    deletedCollectionIds: [],
    feedback: [],
    weights: { ...DEFAULT_WEIGHTS },
    pending: null,
    snapshots: [],
    chat: [],
    selectedPostId: null,
  };
}

function workspaceFromMirror(
  state: AppState,
  id: string,
  label?: string,
): PersonaWorkspace {
  return {
    id,
    label: (label || state.persona.name || "未命名人设").trim(),
    persona: clonePersona(state.persona),
    updatedAt: new Date().toISOString(),
    calendarStart: state.calendarStart,
    scheduleAsOf: state.scheduleAsOf,
    posts: state.posts,
    weekMeta: state.weekMeta,
    insights: state.insights,
    deletedInsightIds: state.deletedInsightIds ?? [],
    deletedPostIds: state.deletedPostIds ?? [],
    collections: state.collections ?? [],
    deletedCollectionIds: state.deletedCollectionIds ?? [],
    selectedPostId: state.selectedPostId,
    feedback: state.feedback,
    weights: { ...state.weights },
    pending: state.pending,
    snapshots: state.snapshots,
    chat: state.chat,
  };
}

function mirrorFromWorkspace(ws: PersonaWorkspace): Omit<
  AppState,
  "version" | "activeWorkspaceId" | "workspaces"
> {
  const deleted = new Set((ws.deletedInsightIds ?? []).map(String));
  const packed = readWorkspaceCollections(ws);
  return {
    persona: ensurePersonaTopicSeeds(clonePersona(ws.persona)),
    calendarStart: ws.calendarStart,
    scheduleAsOf: ws.scheduleAsOf,
    posts: withoutDeletedPosts(packed.posts, ws.deletedPostIds),
    weekMeta: ws.weekMeta,
    insights: (ws.insights ?? []).filter((i) => !deleted.has(String(i.id))),
    deletedInsightIds: ws.deletedInsightIds ?? [],
    deletedPostIds: normalizeDeletedPostIds(ws.deletedPostIds),
    collections: packed.collections,
    deletedCollectionIds: packed.deletedCollectionIds,
    feedback: ws.feedback,
    weights: { ...ws.weights },
    pending: ws.pending,
    snapshots: ws.snapshots,
    chat: ws.chat,
    selectedPostId: ws.selectedPostId,
  };
}

/** Persist active mirror into workspaces[]. */
export function syncActiveWorkspace(state: AppState): AppState {
  if (!state.activeWorkspaceId) return state;
  const idx = state.workspaces.findIndex((w) => w.id === state.activeWorkspaceId);
  if (idx < 0) return state;
  const workspaces = [...state.workspaces];
  workspaces[idx] = workspaceFromMirror(state, state.activeWorkspaceId, workspaces[idx].label);
  return { ...state, workspaces };
}

export function createInitialState(): AppState {
  return {
    version: 4,
    activeWorkspaceId: null,
    workspaces: [],
    ...emptyActiveMirror(),
  };
}

function scorePosts(posts: CalendarPost[]): number {
  let n = 0;
  for (const p of posts) {
    n += 1;
    if (p.status === "drafted") n += 80;
    if (p.status === "published") n += 100;
    const body = p.draft?.body?.trim() ?? "";
    if (body) n += 40 + Math.min(body.length, 8000) / 80;
    n += (p.draft?.titles?.filter(Boolean).length ?? 0) * 8;
    n += (p.materials?.length ?? 0) * 12;
    if (p.draft?.extra?.trim()) n += 30;
    if (p.draft?.coverPrompt?.trim()) n += 20;
  }
  return n;
}

/** Higher = more user work. Empty onboarding is 0; a launched calendar is > 0. */
export function plannerSubstanceScore(state: AppState): number {
  const flushed = syncActiveWorkspace(state);
  let score = flushed.workspaces.length * 50;
  for (const w of flushed.workspaces) {
    score += scorePosts(w.posts);
    score += (w.insights?.length ?? 0) * 20;
    score += (w.chat ?? []).filter((m) => m.role === "user").length * 10;
  }
  if (!flushed.workspaces.length) {
    score += scorePosts(flushed.posts);
    score += (flushed.insights?.length ?? 0) * 20;
  }
  return Math.floor(score);
}

export function plannerHasContent(state: AppState): boolean {
  return plannerSubstanceScore(state) > 0;
}

/** Repair active selection. Never invent notes — saved / cloud data is canonical. */
export function ensureInitialNotes(state: AppState): AppState {
  const flushed = syncActiveWorkspace(state);
  if (!flushed.workspaces.length) return flushed;
  const workspaces = flushed.workspaces;
  const activeId =
    (flushed.activeWorkspaceId &&
    workspaces.some((w) => w.id === flushed.activeWorkspaceId)
      ? flushed.activeWorkspaceId
      : null) ||
    workspaces[0]?.id ||
    null;
  if (!activeId) return flushed;
  const active = workspaces.find((w) => w.id === activeId)!;
  const selected =
    (flushed.selectedPostId &&
    active.posts.some((p) => p.id === flushed.selectedPostId)
      ? flushed.selectedPostId
      : null) ||
    active.selectedPostId ||
    active.posts[0]?.id ||
    null;
  const nextActive = { ...active, selectedPostId: selected };
  return {
    ...flushed,
    activeWorkspaceId: activeId,
    workspaces: workspaces.map((w) => (w.id === activeId ? nextActive : w)),
    ...mirrorFromWorkspace(nextActive),
  };
}

/** Start a new persona workspace from a launch preset (keeps other workspaces). */
export function startFromPreset(state: AppState, presetId: PresetId): AppState {
  const flushed = syncActiveWorkspace(state);
  if (flushed.workspaces.length >= MAX_SAVED_PERSONAS) {
    return flushed;
  }
  if (
    presetId === "custom" &&
    customPersonaCount(flushed.workspaces) >= MAX_CUSTOM_PERSONAS
  ) {
    return flushed;
  }
  const persona = ensurePersonaTopicSeeds(getPreset(presetId));
  const today = todayLocal();
  const cal = buildYearCalendar(defaultCalendarStart(), persona, INITIAL_PLAN_WEEKS);
  const id = newWorkspaceId();
  const label =
    PERSONA_PRESETS.find((p) => p.id === presetId)?.label || persona.name;
  const ws: PersonaWorkspace = {
    id,
    label,
    persona,
    updatedAt: new Date().toISOString(),
    calendarStart: cal.startDate,
    scheduleAsOf: today,
    posts: cal.posts,
    weekMeta: cal.weeks.map((w) => ({
      week: w.week,
      postsPerWeek: w.postsPerWeek,
    })),
    insights: [],
    deletedInsightIds: [],
    deletedPostIds: [],
    collections: [],
    deletedCollectionIds: [],
    selectedPostId: cal.posts[0]?.id ?? null,
    feedback: [],
    weights: { ...DEFAULT_WEIGHTS },
    pending: null,
    snapshots: [],
    chat: [welcomeChat(persona)],
  };
  return {
    ...flushed,
    version: 4,
    activeWorkspaceId: id,
    workspaces: [...flushed.workspaces, ws],
    ...mirrorFromWorkspace(ws),
  };
}

export function activateWorkspace(state: AppState, id: string): AppState {
  const flushed = syncActiveWorkspace(state);
  const ws = flushed.workspaces.find((w) => w.id === id);
  if (!ws) return flushed;
  return rollUnpublishedSchedule({
    ...flushed,
    activeWorkspaceId: id,
    ...mirrorFromWorkspace(ws),
  });
}

export function deleteWorkspace(state: AppState, id: string): AppState {
  const flushed = syncActiveWorkspace(state);
  const workspaces = flushed.workspaces.filter((w) => w.id !== id);
  if (flushed.activeWorkspaceId !== id) {
    return { ...flushed, workspaces };
  }
  const next = workspaces[0];
  if (!next) {
    return {
      ...createInitialState(),
    };
  }
  return rollUnpublishedSchedule({
    ...flushed,
    workspaces,
    activeWorkspaceId: next.id,
    ...mirrorFromWorkspace(next),
  });
}

/**
 * Move published notes onto the week that contains their publishedAt,
 * instead of freezing that date onto whatever week label they currently sit on.
 */
function relocatePublishedPostsByDate(state: AppState): AppState {
  const published = state.posts.filter(
    (p) => p.status === "published" && p.publishedAt,
  );
  if (!published.length) return state;

  const earliest = published
    .map((p) => p.publishedAt!)
    .sort()[0];
  const origin = mondayOfContainingWeek(earliest);
  const targetById = new Map(
    published.map((p) => [p.id, weekNumberForDate(origin, p.publishedAt!)]),
  );
  const needsMove = published.some((p) => p.week !== targetById.get(p.id));
  if (!needsMove) {
    return state.calendarStart === origin
      ? state
      : { ...state, calendarStart: origin };
  }

  const sourceWeeks = new Set(published.map((p) => p.week));
  const targetWeeks = new Set(targetById.values());
  let posts = state.posts.map((p) => {
    const week = targetById.get(p.id);
    if (week == null) return p;
    return {
      ...p,
      week,
      weekStart: weekStartForWeek(origin, week),
      phase: p.phase,
    };
  });

  for (const week of new Set([...sourceWeeks, ...targetWeeks])) {
    posts = reindexWeek(posts, week);
  }
  posts.sort((a, b) => a.week - b.week || a.indexInWeek - b.indexInWeek);

  return { ...state, posts, calendarStart: origin };
}

/**
 * Unpublished notes always come after every published note.
 * Cohorts that still share a week with a published note, or sit on an earlier
 * week, move to the weeks after the last published one. assignWeekMondays
 * then gives those weeks a later Monday.
 */
function placeUnpublishedAfterPublished(state: AppState): AppState {
  const published = state.posts.filter((post) => post.status === "published");
  const unpublished = state.posts
    .filter((post) => post.status !== "published")
    .sort((a, b) => a.week - b.week || a.indexInWeek - b.indexInWeek);
  if (!published.length || !unpublished.length) return state;

  const publishedWeeks = new Set(published.map((post) => post.week));
  const maxPublishedWeek = published.reduce(
    (max, post) => Math.max(max, post.week),
    0,
  );
  if (unpublished.every((post) => post.week > maxPublishedWeek)) return state;

  const cohorts: CalendarPost[][] = [];
  for (const post of unpublished) {
    const last = cohorts[cohorts.length - 1];
    if (!last || last[0].week !== post.week) cohorts.push([post]);
    else last.push(post);
  }

  const newWeekByOld = new Map<number, number>();
  cohorts.forEach((group, index) => {
    newWeekByOld.set(group[0].week, maxPublishedWeek + 1 + index);
  });

  const moved = unpublished.map((post) => {
    const week = newWeekByOld.get(post.week)!;
    const cohort = cohorts[cohorts.findIndex((group) => group[0].week === post.week)];
    const indexInWeek = cohort.findIndex((item) => item.id === post.id);
    if (post.week === week && post.indexInWeek === indexInWeek) return post;
    return {
      ...post,
      week,
      indexInWeek,
      phase: phaseForWeek(week, state.persona),
    };
  });

  let posts = [...published, ...moved];
  const touched = new Set<number>([
    ...unpublished.map((post) => post.week),
    ...moved.map((post) => post.week),
  ]);
  for (const week of touched) {
    posts = reindexWeek(posts, week);
  }
  posts.sort((a, b) => a.week - b.week || a.indexInWeek - b.indexInWeek);

  const oldQuota = new Map(
    state.weekMeta.map((row) => [row.week, row.postsPerWeek]),
  );
  const weeks = [...new Set(posts.map((post) => post.week))].sort((a, b) => a - b);
  const weekMeta = weeks.map((week) => {
    const count = posts.filter((post) => post.week === week).length;
    const source = [...newWeekByOld.entries()].find(([, next]) => next === week)?.[0];
    if (publishedWeeks.has(week)) {
      return {
        week,
        postsPerWeek: Math.max(oldQuota.get(week) ?? count, count),
      };
    }
    const carried = source != null ? oldQuota.get(source) : oldQuota.get(week);
    const sourceWasMixed = source != null && publishedWeeks.has(source);
    return {
      week,
      postsPerWeek: sourceWasMixed
        ? count
        : Math.max(carried ?? count, count),
    };
  });

  return { ...state, posts, weekMeta };
}

/**
 * Published notes stay on the week they were posted.
 * Unpublished notes always come after them, on a later Monday.
 * A week that passes without publishing slides forward.
 */
export function rollUnpublishedSchedule(
  state: AppState,
  today = todayLocal(),
): AppState {
  const relocated = relocatePublishedPostsByDate(state);
  const slid = placeUnpublishedAfterPublished(relocated);
  const { posts, calendarStart } = assignWeekMondays(slid.posts, today);
  const unchanged =
    slid.scheduleAsOf === today &&
    slid.calendarStart === calendarStart &&
    slid.posts.length === posts.length &&
    slid.posts.every((post, i) => {
      const next = posts[i];
      return (
        post.id === next.id &&
        post.week === next.week &&
        post.weekStart === next.weekStart &&
        post.indexInWeek === next.indexInWeek
      );
    });
  if (unchanged) return slid === state ? state : slid;
  return {
    ...slid,
    posts,
    calendarStart,
    scheduleAsOf: today,
  };
}

/**
 * Full-year rebuild (migration / recovery). Published + drafted keep status,
 * materials, and locked schedule; planned topics are fully refreshed.
 */
export function rebuildFullCalendarFromPersona(
  state: AppState,
  persona: CreatorPersona,
  calendarStart?: string,
): AppState {
  const p = ensurePersonaTopicSeeds(persona);
  const today = todayLocal();
  const start =
    calendarStart || state.calendarStart || defaultCalendarStart();
  const cal = buildYearCalendar(start, p);
  const oldById = new Map(state.posts.map((post) => [post.id, post]));

  const posts = cal.posts.map((post) => {
    const prev = oldById.get(post.id);
    if (!prev) return post;
    const keepDraft =
      prev.status === "published" ||
      prev.status === "drafted" ||
      postDraftHasUserInputs(prev.draft);
    const status =
      prev.status === "published" || prev.status === "drafted"
        ? prev.status
        : keepDraft
          ? "drafted"
          : post.status;
    return {
      ...post,
      materials: prev.materials ?? [],
      status,
      publishedAt:
        status === "published" ? prev.publishedAt || today : undefined,
      weekStart:
        status === "published" && prev.weekStart
          ? prev.weekStart
          : post.weekStart,
      titleHint:
        status === "published" || status === "drafted"
          ? prev.titleHint
          : post.titleHint,
      angle:
        status === "published" || status === "drafted"
          ? prev.angle
          : post.angle,
      hooks:
        status === "published" || status === "drafted"
          ? prev.hooks
          : post.hooks,
      trustAnchor:
        status === "published" || status === "drafted"
          ? prev.trustAnchor
          : post.trustAnchor,
      format:
        status === "published" || status === "drafted"
          ? prev.format
          : post.format,
      pillar:
        status === "published" || status === "drafted"
          ? prev.pillar
          : post.pillar,
      lane:
        status === "published" || status === "drafted"
          ? prev.lane
          : post.lane,
      draft: keepDraft ? prev.draft : post.draft,
      collectionId: prev.collectionId,
      collectionSetAt: prev.collectionSetAt,
    };
  });

  return {
    ...state,
    version: 4,
    persona: p,
    calendarStart: cal.startDate,
    scheduleAsOf: today,
    posts,
    weekMeta: cal.weeks.map((w) => ({
      week: w.week,
      postsPerWeek: w.postsPerWeek,
    })),
    pending: null,
    selectedPostId:
      posts.find((x) => x.id === state.selectedPostId)?.id ??
      posts[0]?.id ??
      null,
  };
}

/**
 * Rebuild from persona: drop other *planned* weeks; keep published + drafted.
 * If nothing locked, seed the first INITIAL_PLAN_WEEKS weeks.
 */
export function rebuildCalendarFromPersona(
  state: AppState,
  persona: CreatorPersona,
  calendarStart?: string,
): AppState {
  const p = ensurePersonaTopicSeeds(persona);
  const today = todayLocal();
  const locked = state.posts
    .filter(
      (post) =>
        post.status === "published" ||
        post.status === "drafted" ||
        postDraftHasUserInputs(post.draft),
    )
    .map((post) =>
      post.status === "planned" && postDraftHasUserInputs(post.draft)
        ? { ...post, status: "drafted" as const }
        : post,
    );

  if (!locked.length) {
    const start = mondayOnOrAfter(
      calendarStart || state.calendarStart || defaultCalendarStart(),
    );
    const cal = buildYearCalendar(start, p, INITIAL_PLAN_WEEKS);
    return rollUnpublishedSchedule({
      ...state,
      version: 4,
      persona: p,
      calendarStart: cal.startDate,
      scheduleAsOf: today,
      posts: cal.posts,
      weekMeta: cal.weeks.map((w) => ({
        week: w.week,
        postsPerWeek: w.postsPerWeek,
      })),
      pending: null,
      selectedPostId: cal.posts[0]?.id ?? null,
      chat: state.chat.length ? state.chat : [welcomeChat(p)],
    });
  }

  const usedTitles = new Set(
    locked.flatMap((post) => [post.titleHint, ...(post.draft?.titles ?? [])]),
  );
  const usedThemes = coveredThemesFromPosts(locked);

  const maxWeek = locked.reduce((max, post) => Math.max(max, post.week), 0);
  const nextWeek = maxWeek + 1;

  const todayMonday = mondayOfContainingWeek(today);
  let nextWeekStart = todayMonday;
  if (locked.length) {
    const latestWeekStart = locked
      .filter((post) => post.week === maxWeek)
      .reduce(
        (max, post) => (post.weekStart > max ? post.weekStart : max),
        locked.find((post) => post.week === maxWeek)?.weekStart ||
          locked[0].weekStart,
      );
    const afterLatest = addDays(latestWeekStart, 7);
    nextWeekStart = afterLatest >= todayMonday ? afterLatest : todayMonday;
  }

  const built = buildWeekPosts({
    week: nextWeek,
    weekStart: nextWeekStart,
    persona: p,
    usedTitles,
    usedThemes,
    earlierPosts: locked,
    diaryFloor: maxDiaryDay(locked),
  });

  const posts = [...locked, ...built.posts].sort(
    (a, b) => a.week - b.week || a.indexInWeek - b.indexInWeek,
  );

  const weekMetaByWeek = new Map<number, { week: number; postsPerWeek: number }>();
  for (const post of locked) {
    const existing = weekMetaByWeek.get(post.week);
    const count = locked.filter((x) => x.week === post.week).length;
    if (!existing) {
      weekMetaByWeek.set(post.week, {
        week: post.week,
        postsPerWeek:
          state.weekMeta.find((w) => w.week === post.week)?.postsPerWeek ??
          count,
      });
    }
  }
  weekMetaByWeek.set(nextWeek, {
    week: nextWeek,
    postsPerWeek: built.week.postsPerWeek,
  });

  return rollUnpublishedSchedule({
    ...state,
    version: 4,
    persona: p,
    calendarStart:
      state.calendarStart || calendarStart || nextWeekStart,
    scheduleAsOf: today,
    posts,
    weekMeta: Array.from(weekMetaByWeek.values()).sort(
      (a, b) => a.week - b.week,
    ),
    pending: null,
    selectedPostId:
      posts.find((x) => x.id === state.selectedPostId)?.id ??
      built.posts[0]?.id ??
      posts[0]?.id ??
      null,
  });
}

/** Planned notes follow this persona's own columns. Drafts stay. */
/** A planner placeholder rather than a real title: a bare diary day or a one-word subtitle. */
function weakTopicTitle(title: string): boolean {
  const compact = title.replace(/\s/g, "");
  if (/^求职第\d+天$/.test(compact)) return true;
  const sub = compact.split(/[｜|]/)[1];
  return sub !== undefined && Array.from(sub).length < 4;
}

export function rewriteCollidingPlannedPosts(state: AppState): AppState {
  const persona = ensurePersonaTopicSeeds(state.persona);
  const ordered = [...state.posts].sort(
    (a, b) => a.week - b.week || a.indexInWeek - b.indexInWeek,
  );
  const history: CalendarPost[] = [];
  const replacements = new Map<string, CalendarPost>();

  for (const post of ordered) {
    const locked =
      post.status !== "planned" || postDraftHasUserInputs(post.draft);
    if (locked) {
      history.push(post);
      continue;
    }
    const built = buildWeekPosts({
      week: post.week,
      weekStart: post.weekStart,
      persona,
      earlierPosts: history,
      diaryFloor: maxDiaryDay(history),
      count: 1,
    });
    const fresh = built.posts[0];
    if (!fresh) {
      history.push(post);
      continue;
    }
    // Keep a planned title (often model-written) unless it is broken, repeats an earlier theme,
    // or no longer fits this slot's column or diary day.
    const keep =
      fresh.lane === post.lane &&
      diaryDayInText(fresh.titleHint) === diaryDayInText(post.titleHint) &&
      !weakTopicTitle(post.titleHint) &&
      !themeCollides(coveredThemesFromPosts(history), post.titleHint);
    if (keep) {
      history.push(post);
      continue;
    }
    const next = {
      ...post,
      pillar: fresh.pillar,
      lane: fresh.lane,
      titleHint: fresh.titleHint,
      angle: fresh.angle,
      hooks: fresh.hooks,
      format: fresh.format,
      trustAnchor: fresh.trustAnchor,
    };
    if (
      next.titleHint !== post.titleHint ||
      next.lane !== post.lane ||
      next.angle !== post.angle
    ) {
      replacements.set(post.id, next);
    }
    history.push(next);
  }

  const titled = state.posts.map((post) => replacements.get(post.id) ?? post);
  const titles = titled.map((post) => post.titleHint);
  let angleChanged = false;
  const posts = titled.map((post) => {
    if (post.status === "published") return post;
    let next = post;
    const bare = post.titleHint.replace(/\s/g, "").match(/^求职第(\d+)天$/);
    if (bare) {
      const withSubtitle = diaryTitle(
        `求职第${bare[1]}天`,
        persona,
        titled.filter((item) => item.id !== post.id),
        "",
      );
      if (withSubtitle !== post.titleHint) {
        next = { ...next, titleHint: withSubtitle };
      }
    }
    if (next.angle?.includes("「")) {
      const angle = repairQuotedCuts(next.angle, titles);
      if (angle !== next.angle) next = { ...next, angle };
    }
    if (next !== post) angleChanged = true;
    return next;
  });
  if (!replacements.size && !angleChanged) return state;
  return { ...state, persona, posts };
}

function noteOn(post: CalendarPost): string {
  return post.plannedFor || post.publishedAt || post.weekStart;
}

/** Notes land every 2–4 days (or whatever range the persona wrote), not in a 7-day clump. */
function appendSpacedPosts(
  state: AppState,
  persona: ReturnType<typeof ensurePersonaTopicSeeds>,
  cadence: { min: number; max: number },
): AppState {
  const { step } = updateSpacing(cadence);
  const anchor = [...state.posts].sort((a, b) => a.week - b.week).at(-1);
  const lastDate = state.posts.map(noteOn).sort().at(-1) || anchor?.weekStart || todayLocal();
  const horizon = addDays(mondayOfContainingWeek(lastDate), 13);
  let date = addDays(lastDate, step);
  const today = todayLocal();
  if (date < today) date = today;
  const history = [...state.posts];
  const ids = new Set(history.map((post) => post.id));
  const usedTitles = new Set(
    history.flatMap((post) => [post.titleHint, ...(post.draft?.titles ?? [])]),
  );
  const usedThemes = coveredThemesFromPosts(history);
  const added: CalendarPost[] = [];
  while (date <= horizon && added.length < 4) {
    const monday = mondayOfContainingWeek(date);
    const week = anchor
      ? anchor.week + Math.round(diffCalendarDays(anchor.weekStart, monday) / 7)
      : 1;
    const indexInWeek = history.filter((post) => post.week === week).length;
    const built = buildWeekPosts({
      week,
      weekStart: monday,
      persona,
      count: 1,
      usedTitles,
      usedThemes,
      earlierPosts: history,
      diaryFloor: maxDiaryDay(history),
    });
    const fresh = built.posts[0];
    if (!fresh) break;
    const placed: CalendarPost = {
      ...fresh,
      id: uniqueCalendarPostId(ids, week, indexInWeek),
      week,
      weekStart: monday,
      indexInWeek,
      plannedFor: date,
    };
    added.push(placed);
    history.push(placed);
    usedTitles.add(placed.titleHint);
    date = addDays(date, step);
  }
  if (!added.length) return state;
  const posts = history.sort(
    (a, b) => a.week - b.week || a.indexInWeek - b.indexInWeek,
  );
  const weeks = [...new Set(posts.map((post) => post.week))].sort((a, b) => a - b);
  const weekMeta = weeks.map((week) => ({
    week,
    postsPerWeek: Math.max(
      state.weekMeta.find((row) => row.week === week)?.postsPerWeek ?? 0,
      posts.filter((post) => post.week === week).length,
    ),
  }));
  return rollUnpublishedSchedule({
    ...state,
    posts,
    weekMeta,
    selectedPostId: state.selectedPostId ?? added[0]?.id ?? null,
  });
}

/** Append one more future week of planned posts after the current frontier. */
export function appendNextCalendarWeek(state: AppState): AppState {
  state = rewriteCollidingPlannedPosts(state);
  const p = ensurePersonaTopicSeeds(state.persona);
  const cadence = overallUpdateDays(p);
  if (cadence) return appendSpacedPosts(state, p, cadence);
  const maxWeek = state.posts.reduce((max, post) => Math.max(max, post.week), 0);
  const nextWeek = maxWeek + 1;
  const todayMonday = mondayOfContainingWeek(todayLocal());

  let nextWeekStart = todayMonday;
  if (state.posts.length) {
    const frontier = state.posts.filter((post) => post.week === maxWeek);
    const frontierStart = frontier.reduce(
      (max, post) => (post.weekStart > max ? post.weekStart : max),
      frontier[0]?.weekStart || state.calendarStart,
    );
    const after = addDays(frontierStart, 7);
    nextWeekStart = after >= todayMonday ? after : todayMonday;
  }

  const usedTitles = new Set(
    state.posts.flatMap((post) => [
      post.titleHint,
      ...(post.draft?.titles ?? []),
    ]),
  );
  const usedThemes = coveredThemesFromPosts(state.posts);
  const built = buildWeekPosts({
    week: nextWeek,
    weekStart: nextWeekStart,
    persona: p,
    usedTitles,
    usedThemes,
    earlierPosts: state.posts,
    diaryFloor: maxDiaryDay(state.posts),
  });

  const posts = [...state.posts, ...built.posts].sort(
    (a, b) => a.week - b.week || a.indexInWeek - b.indexInWeek,
  );

  const weekMeta = [
    ...state.weekMeta.filter((w) => w.week !== nextWeek),
    { week: nextWeek, postsPerWeek: built.week.postsPerWeek },
  ].sort((a, b) => a.week - b.week);

  return rollUnpublishedSchedule({
    ...state,
    posts,
    weekMeta,
    selectedPostId: state.selectedPostId ?? built.posts[0]?.id ?? null,
  });
}

export function updatePersonaFields(
  state: AppState,
  persona: CreatorPersona,
): AppState {
  return {
    ...state,
    persona: ensurePersonaTopicSeeds(persona),
  };
}

function clipTopicTitle(input: string): string {
  return phraseWithin(input, 20) || "";
}

/** Replace a freshly planned week when the model offers a non-repeating continuation. */
export function applyWeekTopicPatches(
  state: AppState,
  patches: { id: string; titleHint: string; angle: string }[],
  originals: Map<string, string>,
): AppState {
  const covered = coveredThemesFromPosts(
    state.posts.filter((post) => !originals.has(post.id)),
  );
  let changed = false;
  const posts = state.posts.map((post) => {
    const original = originals.get(post.id);
    if (!original || post.status !== "planned" || post.titleHint !== original) {
      return post;
    }
    const hit = patches.find((item) => item.id === post.id);
    const titleHint = clipTopicTitle(hit?.titleHint || "");
    const angle = (hit?.angle || "").trim().slice(0, 220);
    if (!titleHint || !angle) return post;
    const day = diaryDayInText(post.titleHint);
    const nextDay = diaryDayInText(titleHint);
    if (day && nextDay !== day) return post;
    const furthest = maxDiaryDay(state.posts.filter((item) => item.id !== post.id));
    if (nextDay && nextDay <= furthest) return post;
    if (post.lane && titleHint && !titleHint.includes(post.lane) && post.lane === "求职日记" && !nextDay) {
      return post;
    }
    if (post.lane === "求职日记") {
      const sub = titleHint.split("｜")[1] || "";
      if (Array.from(sub).length < 4) return post;
      if (/重启笔记|求职干货|求职干$|小日常|不定时|掉落|每\d(?!\d)/.test(titleHint)) {
        return post;
      }
    }
    if (themeCollides(covered, titleHint)) return post;
    const key = themeKey(titleHint);
    if (key.length >= 2) covered.add(key);
    changed = true;
    return { ...post, titleHint, angle };
  });
  return changed ? { ...state, posts } : state;
}

/** Save / update current persona into the active workspace (or create one). */
export function upsertSavedPersona(
  state: AppState,
  persona: CreatorPersona,
  opts?: { id?: string | null; label?: string },
): { state: AppState; error?: string; id?: string } {
  const ready = ensurePersonaTopicSeeds({
    ...clonePersona(persona),
    presetId: persona.presetId === "custom" ? "custom" : persona.presetId,
  });
  const label = (opts?.label || ready.name || "未命名人设").trim();
  const flushed = syncActiveWorkspace(state);
  const existingId = opts?.id ?? flushed.activeWorkspaceId;

  if (existingId) {
    const idx = flushed.workspaces.findIndex((w) => w.id === existingId);
    if (idx >= 0) {
      const withPersona = {
        ...flushed,
        activeWorkspaceId: existingId,
        persona: ready,
      };
      const workspaces = [...flushed.workspaces];
      workspaces[idx] = {
        ...workspaceFromMirror(withPersona, existingId, label),
        label,
      };
      return {
        state: {
          ...withPersona,
          workspaces,
        },
        id: existingId,
      };
    }
  }

  if (flushed.workspaces.length >= MAX_SAVED_PERSONAS) {
    return {
      state: flushed,
      error: `人设最多 ${MAX_SAVED_PERSONAS} 个，请先删除一个再保存`,
    };
  }
  if (
    ready.presetId === "custom" &&
    customPersonaCount(flushed.workspaces) >= MAX_CUSTOM_PERSONAS
  ) {
    return {
      state: flushed,
      error: `自定义人设最多 ${MAX_CUSTOM_PERSONAS} 个，请先删除一个再新建`,
    };
  }

  const id = newWorkspaceId();
  const seeded = rebuildCalendarFromPersona(
    {
      ...flushed,
      activeWorkspaceId: id,
      persona: ready,
      posts: [],
      weekMeta: [],
      insights: [],
      deletedInsightIds: [],
      deletedPostIds: [],
      collections: [],
      deletedCollectionIds: [],
      selectedPostId: null,
      chat: [welcomeChat(ready)],
    },
    ready,
  );
  const ws = workspaceFromMirror(seeded, id, label);
  return {
    state: {
      ...seeded,
      activeWorkspaceId: id,
      workspaces: [...flushed.workspaces, ws],
    },
    id,
  };
}

export function deleteSavedPersona(state: AppState, id: string): AppState {
  return deleteWorkspace(state, id);
}

export function selectSavedPersona(state: AppState, id: string): AppState {
  return activateWorkspace(state, id);
}

function migrateParsed(
  parsed: Omit<Partial<AppState>, "version"> & { version?: number } & {
    savedPersonas?: SavedPersonaSlot[];
    activeSavedPersonaId?: string | null;
  },
): AppState {
  const fallback = createInitialState();

  if (parsed.version === 4 && Array.isArray(parsed.workspaces)) {
    const workspaces = parsed.workspaces
      .slice(0, MAX_SAVED_PERSONAS)
      .map((w) => {
        const packed = readWorkspaceCollections({
          collections: w.collections,
          deletedCollectionIds: w.deletedCollectionIds,
          posts: Array.isArray(w.posts) ? w.posts : [],
        });
        return {
          ...w,
          id: String(w.id || newWorkspaceId()),
          label: String(w.label || w.persona?.name || "未命名人设"),
          persona: ensurePersonaTopicSeeds(normalizePersona(w.persona)),
          posts: withoutDeletedPosts(
            packed.posts,
            normalizeDeletedPostIds(w.deletedPostIds),
          ),
          collections: packed.collections,
          deletedCollectionIds: packed.deletedCollectionIds,
          deletedPostIds: normalizeDeletedPostIds(w.deletedPostIds),
          weekMeta: Array.isArray(w.weekMeta) ? w.weekMeta : [],
          deletedInsightIds: Array.isArray(w.deletedInsightIds)
            ? w.deletedInsightIds.map(String).slice(0, MAX_DELETED_INSIGHT_IDS)
            : [],
          insights: (() => {
            const deleted = new Set(
              Array.isArray(w.deletedInsightIds)
                ? w.deletedInsightIds.map(String)
                : [],
            );
            return (Array.isArray(w.insights) ? w.insights : []).filter(
              (i) => !deleted.has(String(i.id)),
            );
          })(),
          feedback: Array.isArray(w.feedback) ? w.feedback : [],
          weights: { ...DEFAULT_WEIGHTS, ...(w.weights ?? {}) },
          pending: w.pending ?? null,
          snapshots: Array.isArray(w.snapshots) ? w.snapshots : [],
          chat: Array.isArray(w.chat) ? w.chat : [],
          selectedPostId: w.selectedPostId ?? null,
          calendarStart: w.calendarStart || defaultCalendarStart(),
          scheduleAsOf: w.scheduleAsOf || todayLocal(),
          updatedAt: w.updatedAt || new Date().toISOString(),
        };
      });
    const activeId =
      parsed.activeWorkspaceId &&
      workspaces.some((w) => w.id === parsed.activeWorkspaceId)
        ? parsed.activeWorkspaceId
        : workspaces[0]?.id ?? null;
    if (!activeId) return fallback;
    const active = workspaces.find((w) => w.id === activeId)!;
    return ensureInitialNotes({
      version: 4,
      activeWorkspaceId: activeId,
      workspaces,
      ...mirrorFromWorkspace(active),
    });
  }

  const persona = ensurePersonaTopicSeeds(
    normalizePersona(
      (parsed as { persona?: Partial<CreatorPersona> }).persona ??
        fallback.persona,
    ),
  );

  if (parsed.version === 3 && parsed.posts?.length) {
    const primaryId = newWorkspaceId();
    const primary: PersonaWorkspace = {
      id: primaryId,
      label: persona.name || "当前人设",
      persona,
      updatedAt: new Date().toISOString(),
      calendarStart: parsed.calendarStart || defaultCalendarStart(),
      scheduleAsOf:
        parsed.scheduleAsOf || parsed.calendarStart || todayLocal(),
      posts: parsed.posts.map((p) => ({
        ...p,
        publishedAt:
          p.status === "published" ? p.publishedAt || undefined : undefined,
      })),
      weekMeta: parsed.weekMeta?.length ? parsed.weekMeta : [],
      insights: parsed.insights ?? [],
      deletedInsightIds: Array.isArray(parsed.deletedInsightIds)
        ? parsed.deletedInsightIds.map(String).slice(0, MAX_DELETED_INSIGHT_IDS)
        : [],
      deletedPostIds: normalizeDeletedPostIds(parsed.deletedPostIds),
      collections: [],
      deletedCollectionIds: [],
      selectedPostId: parsed.selectedPostId ?? parsed.posts[0]?.id ?? null,
      feedback: parsed.feedback ?? [],
      weights: { ...DEFAULT_WEIGHTS, ...(parsed.weights ?? {}) },
      pending: parsed.pending ?? null,
      snapshots: parsed.snapshots ?? [],
      chat: parsed.chat?.length ? parsed.chat : [welcomeChat(persona)],
    };

    const extras: PersonaWorkspace[] = (parsed.savedPersonas || [])
      .filter((s) => s.id !== parsed.activeSavedPersonaId)
      .slice(0, MAX_SAVED_PERSONAS - 1)
      .map((s) => {
        const p = ensurePersonaTopicSeeds(normalizePersona(s.persona));
        const cal = buildYearCalendar(
          defaultCalendarStart(),
          p,
          INITIAL_PLAN_WEEKS,
        );
        return {
          id: String(s.id || newWorkspaceId()),
          label: String(s.label || p.name || "未命名人设"),
          persona: p,
          updatedAt: String(s.updatedAt || new Date().toISOString()),
          calendarStart: cal.startDate,
          scheduleAsOf: todayLocal(),
          posts: cal.posts,
          weekMeta: cal.weeks.map((w) => ({
            week: w.week,
            postsPerWeek: w.postsPerWeek,
          })),
    insights: [],
    deletedInsightIds: [],
    deletedPostIds: [],
    collections: [],
    deletedCollectionIds: [],
    selectedPostId: cal.posts[0]?.id ?? null,
          feedback: [],
          weights: { ...DEFAULT_WEIGHTS },
          pending: null,
          snapshots: [],
          chat: [welcomeChat(p)],
        };
      });

    const workspaces = [primary, ...extras].slice(0, MAX_SAVED_PERSONAS);
    return {
      version: 4,
      activeWorkspaceId: primaryId,
      workspaces,
      ...mirrorFromWorkspace(primary),
    };
  }

  if (parsed.posts?.length && parsed.version === 2) {
    const soft: AppState = {
      ...fallback,
      persona,
      insights: parsed.insights ?? [],
      feedback: parsed.feedback ?? [],
      chat: parsed.chat?.length ? parsed.chat : [welcomeChat(persona)],
      weights: { ...fallback.weights, ...(parsed.weights as PillarWeights) },
      snapshots: parsed.snapshots ?? [],
      pending: null,
      calendarStart: parsed.calendarStart || fallback.calendarStart,
      selectedPostId: parsed.selectedPostId ?? fallback.selectedPostId,
    };
    const rebuilt = rebuildFullCalendarFromPersona(
      soft,
      persona,
      soft.calendarStart,
    );
    const id = newWorkspaceId();
    const ws = workspaceFromMirror(rebuilt, id, persona.name);
    return {
      ...rebuilt,
      version: 4,
      activeWorkspaceId: id,
      workspaces: [ws],
    };
  }

  if (parsed.posts?.length) {
    const id = newWorkspaceId();
    const ws: PersonaWorkspace = {
      id,
      label: persona.name || "当前人设",
      persona,
      updatedAt: new Date().toISOString(),
      calendarStart: parsed.calendarStart || defaultCalendarStart(),
      scheduleAsOf: parsed.scheduleAsOf || todayLocal(),
      posts: parsed.posts,
      weekMeta: parsed.weekMeta ?? [],
      insights: parsed.insights ?? [],
      deletedInsightIds: Array.isArray(parsed.deletedInsightIds)
        ? parsed.deletedInsightIds.map(String).slice(0, MAX_DELETED_INSIGHT_IDS)
        : [],
      deletedPostIds: normalizeDeletedPostIds(parsed.deletedPostIds),
      collections: [],
      deletedCollectionIds: [],
      selectedPostId: parsed.selectedPostId ?? parsed.posts[0]?.id ?? null,
      feedback: parsed.feedback ?? [],
      weights: { ...DEFAULT_WEIGHTS, ...(parsed.weights ?? {}) },
      pending: parsed.pending ?? null,
      snapshots: parsed.snapshots ?? [],
      chat: parsed.chat?.length ? parsed.chat : [welcomeChat(persona)],
    };
    return {
      version: 4,
      activeWorkspaceId: id,
      workspaces: [ws],
      ...mirrorFromWorkspace(ws),
    };
  }

  return fallback;
}

function persistPlanner(state: AppState) {
  const flushed = syncActiveWorkspace(state);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(flushed));
  if (plannerHasContent(flushed)) {
    localStorage.setItem(BACKUP_KEY, JSON.stringify(flushed));
  }
}

function parsePlannerRaw(raw: string): AppState {
  const parsed = JSON.parse(raw) as Partial<AppState> & { version?: number };
  return assignDiarySeries(
    rebalancePublishedWeeks(rollUnpublishedSchedule(migrateParsed(parsed))),
  );
}

function loadLastGoodPlanner(): AppState | null {
  try {
    const raw = localStorage.getItem(BACKUP_KEY);
    if (!raw) return null;
    const restored = parsePlannerRaw(raw);
    return plannerHasContent(restored) ? restored : null;
  } catch {
    return null;
  }
}

export function loadState(): AppState {
  const fallback = createInitialState();
  if (typeof window === "undefined") return fallback;
  try {
    let raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      for (const key of LEGACY_KEYS) {
        raw = localStorage.getItem(key);
        if (raw) break;
      }
    }
    if (!raw) {
      const restored = loadLastGoodPlanner();
      if (restored) {
        persistPlanner(restored);
        return restored;
      }
      return fallback;
    }
    const migrated = parsePlannerRaw(raw);
    if (!plannerHasContent(migrated)) {
      const restored = loadLastGoodPlanner();
      if (restored) {
        persistPlanner(restored);
        return restored;
      }
    }
    persistPlanner(migrated);
    return migrated;
  } catch {
    return loadLastGoodPlanner() ?? fallback;
  }
}

/** True when any planner key still exists in localStorage. */
export function hasPlannerStorage(): boolean {
  if (typeof window === "undefined") return false;
  try {
    if (localStorage.getItem(STORAGE_KEY) || localStorage.getItem(BACKUP_KEY)) {
      return true;
    }
    return LEGACY_KEYS.some((key) => Boolean(localStorage.getItem(key)));
  } catch {
    return false;
  }
}

export function clearPlannerStorage() {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(BACKUP_KEY);
    localStorage.removeItem(OWNER_KEY);
    for (const key of LEGACY_KEYS) localStorage.removeItem(key);
  } catch {
    /* private mode / blocked */
  }
}

const OWNER_KEY = "restart-planner-owner";

/** The account whose cloud copy this browser's notes were last synced with. */
export function readPlannerOwner(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return localStorage.getItem(OWNER_KEY);
  } catch {
    return null;
  }
}

export function writePlannerOwner(userId: string) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(OWNER_KEY, userId);
  } catch {
    /* private mode / blocked */
  }
}

export function saveState(state: AppState) {
  if (typeof window === "undefined") return;
  persistPlanner(state);
}

export function exportState(state: AppState): string {
  return JSON.stringify(state, null, 2);
}

export function importState(json: string): AppState {
  const parsed = JSON.parse(json) as Partial<AppState> & { version: number };
  return ensureInitialNotes(migrateParsed(parsed));
}

export function updatePost(
  state: AppState,
  postId: string,
  patch: Partial<CalendarPost>,
): AppState {
  return {
    ...state,
    posts: state.posts.map((p) => (p.id === postId ? { ...p, ...patch } : p)),
  };
}

export function setPostPublishStatus(
  state: AppState,
  postId: string,
  status: CalendarPost["status"],
  today = todayLocal(),
): AppState {
  if (status === "published") {
    return rewriteCollidingPlannedPosts(
      rollUnpublishedSchedule(
        updatePost(state, postId, {
          status,
          publishedAt: today,
        }),
        today,
      ),
    );
  }
  return rollUnpublishedSchedule(
    updatePost(state, postId, {
      status,
      publishedAt: undefined,
    }),
    today,
  );
}

function reindexWeek(posts: CalendarPost[], week: number): CalendarPost[] {
  const inWeek = posts.filter((p) => p.week === week);
  const others = posts.filter((p) => p.week !== week);
  const ordered = [
    ...inWeek
      .filter((p) => p.status === "published")
      .sort(
        (a, b) =>
          (a.publishedAt || "").localeCompare(b.publishedAt || "") ||
          a.indexInWeek - b.indexInWeek,
      ),
    ...inWeek
      .filter((p) => p.status !== "published")
      .sort((a, b) => a.indexInWeek - b.indexInWeek),
  ].map((p, i) => ({ ...p, indexInWeek: i }));
  return [...others, ...ordered];
}

/** Snap week labels to Mondays without remapping week numbers. */
export function rebalancePublishedWeeks(state: AppState): AppState {
  return rollUnpublishedSchedule(state);
}

/** Keep drafted notes. New planned notes are only added from 生成下一周. */
function resetUnpublishedToWeekOne(state: AppState): AppState {
  const start = state.calendarStart || defaultCalendarStart();
  const byOldWeek = new Map<number, CalendarPost[]>();
  for (const post of state.posts) {
    const list = byOldWeek.get(post.week) ?? [];
    list.push(post);
    byOldWeek.set(post.week, list);
  }
  const oldWeeks = [...byOldWeek.keys()].sort((a, b) => a - b);
  const drafted: CalendarPost[] = [];
  oldWeeks.forEach((oldWeek, i) => {
    const week = i + 1;
    for (const post of byOldWeek.get(oldWeek) ?? []) {
      if (post.status !== "drafted") continue;
      drafted.push({
        ...post,
        week,
        weekStart: weekStartForWeek(start, week),
        phase: phaseForWeek(week, state.persona),
      });
    }
  });
  const draftedWeeks = [...new Set(drafted.map((post) => post.week))].sort(
    (a, b) => a - b,
  );
  let next: AppState = {
    ...state,
    posts: drafted,
    weekMeta: draftedWeeks.map((week) => ({
      week,
      postsPerWeek: Math.max(
        1,
        drafted.filter((post) => post.week === week).length,
      ),
    })),
  };
  const first = next.posts[0]?.id ?? null;
  return {
    ...next,
    selectedPostId:
      next.posts.some((p) => p.id === next.selectedPostId)
        ? next.selectedPostId
        : first,
  };
}

export function deleteCalendarPost(state: AppState, postId: string): AppState {
  const target = state.posts.find((p) => p.id === postId);
  if (!target) return state;

  const hadPublished = state.posts.some((p) => p.status === "published");
  const deletingPublished = target.status === "published";
  const emptiedWeek = target.week;

  const posts = state.posts.filter((p) => p.id !== postId);
  const selectedPostId =
    state.selectedPostId === postId
      ? posts.find((p) => p.week === emptiedWeek)?.id ?? posts[0]?.id ?? null
      : state.selectedPostId;
  const insights = state.insights.map((insight) => ({
    ...insight,
    assignedPostIds: insight.assignedPostIds.filter((id) => id !== postId),
  }));

  let next: AppState = {
    ...state,
    posts,
    selectedPostId,
    insights,
    deletedPostIds: rememberDeletedPostId(state.deletedPostIds, postId),
  };
  const publishedLeft = next.posts.some((p) => p.status === "published");
  const weekEmpty = !next.posts.some((p) => p.week === emptiedWeek);

  if (hadPublished && deletingPublished && !publishedLeft) {
    return rollUnpublishedSchedule(resetUnpublishedToWeekOne(next));
  }
  if (weekEmpty && deletingPublished && publishedLeft) {
    return rollUnpublishedSchedule(compactWeeksAfterHole(next, emptiedWeek));
  }
  next = {
    ...next,
    weekMeta: next.weekMeta.filter((row) =>
      next.posts.some((post) => post.week === row.week),
    ),
  };
  return rollUnpublishedSchedule(next);
}

function compactWeeksAfterHole(state: AppState, emptiedWeek: number): AppState {
  const start = state.calendarStart || defaultCalendarStart();
  const posts = state.posts.map((post) => {
    if (post.week <= emptiedWeek) return post;
    const week = post.week - 1;
    return {
      ...post,
      week,
      weekStart: weekStartForWeek(start, week),
      phase:
        post.status === "published"
          ? post.phase
          : phaseForWeek(week, state.persona),
    };
  });
  const weekMeta = state.weekMeta
    .filter((w) => w.week !== emptiedWeek)
    .map((w) =>
      w.week > emptiedWeek ? { ...w, week: w.week - 1 } : w,
    )
    .sort((a, b) => a.week - b.week);
  const merged = new Map<number, { week: number; postsPerWeek: number }>();
  for (const meta of weekMeta) {
    merged.set(meta.week, meta);
  }
  let next: AppState = {
    ...state,
    posts,
    weekMeta: [...merged.values()].sort((a, b) => a.week - b.week),
  };
  for (const week of new Set(next.posts.map((p) => p.week))) {
    next = { ...next, posts: reindexWeek(next.posts, week) };
  }
  next = {
    ...next,
    posts: [...next.posts].sort(
      (a, b) => a.week - b.week || a.indexInWeek - b.indexInWeek,
    ),
  };
  return next;
}

/** Save the current editor text and mark the note published in one step. */
export function publishSavedDraft(
  state: AppState,
  postId: string,
  draft: {
    titles: string[];
    titleIndex: number;
    body: string;
    tags: string[];
    extra?: string;
    coverPrompt?: string;
    hasCover?: boolean;
    coverUpdatedAt?: string;
    userEdited?: boolean;
  },
  today = todayLocal(),
): AppState {
  const saved = savePostDraft(state, postId, draft);
  return setPostPublishStatus(saved, postId, "published", today);
}

/** Persist generate draft; bump planned → drafted; sync titleHint from chosen title. */
export function savePostDraft(
  state: AppState,
  postId: string,
  draft: {
    titles: string[];
    titleIndex: number;
    body: string;
    tags: string[];
    extra?: string;
    coverPrompt?: string;
    hasCover?: boolean;
    coverUpdatedAt?: string;
    userEdited?: boolean;
  },
): AppState {
  const post = state.posts.find((p) => p.id === postId);
  if (!post) return state;
  const title =
    draft.titles[draft.titleIndex]?.trim() ||
    draft.titles[0]?.trim() ||
    post.titleHint;
  const extra =
    draft.extra !== undefined
      ? draft.extra.trim() || undefined
      : post.draft?.extra;
  const coverPrompt =
    draft.coverPrompt !== undefined
      ? draft.coverPrompt.trim() || undefined
      : post.draft?.coverPrompt;
  const nextStatus =
    post.status === "published" ? "published" : ("drafted" as const);
  const userEdited =
    draft.userEdited !== undefined
      ? draft.userEdited
      : post.draft?.userEdited;
  const prev = post.draft;
  const textChanged =
    !prev ||
    prev.body !== draft.body ||
    !sameStringList(prev.titles, draft.titles) ||
    prev.titleIndex !== draft.titleIndex ||
    (prev.extra ?? "") !== (extra ?? "") ||
    (prev.coverPrompt ?? "") !== (coverPrompt ?? "") ||
    !sameStringList(prev.tags, draft.tags) ||
    Boolean(prev.userEdited) !== Boolean(userEdited);
  return updatePost(state, postId, {
    titleHint: title || post.titleHint,
    status: nextStatus,
    publishedAt: nextStatus === "published" ? post.publishedAt : undefined,
    draft: {
      titles: draft.titles,
      titleIndex: draft.titleIndex,
      body: draft.body,
      tags: draft.tags,
      extra,
      coverPrompt,
      hasCover:
        draft.hasCover !== undefined ? draft.hasCover : post.draft?.hasCover,
      coverUpdatedAt:
        draft.coverUpdatedAt !== undefined
          ? draft.coverUpdatedAt
          : post.draft?.coverUpdatedAt,
      userEdited,
      editedAt: textChanged
        ? new Date(Math.max(Date.now(), (Date.parse(prev?.editedAt ?? "") || 0) + 1)).toISOString()
        : prev?.editedAt,
    },
  });
}

function sameStringList(a?: string[], b?: string[]): boolean {
  const left = a ?? [];
  const right = b ?? [];
  return left.length === right.length && left.every((item, index) => item === right[index]);
}

export function attachMaterial(
  state: AppState,
  postId: string,
  material: PostMaterial,
  insightId?: string,
): AppState {
  let next = updatePost(state, postId, {
    materials: [
      ...(state.posts.find((p) => p.id === postId)?.materials ?? []),
      material,
    ],
  });
  if (insightId) {
    next = {
      ...next,
      insights: next.insights.map((i) =>
        i.id === insightId
          ? {
              ...i,
              assignedPostIds: Array.from(
                new Set([...i.assignedPostIds, postId]),
              ),
            }
          : i,
      ),
    };
  }
  return next;
}

/** Record inspirations the user polished into this note's body, attaching any that were still in the inbox. */
export function markInsightsUsed(
  state: AppState,
  postId: string,
  insightIds: string[],
  newMaterialId: () => string,
): AppState {
  const post = state.posts.find((p) => p.id === postId);
  if (!post || !insightIds.length) return state;
  const wanted = new Set(insightIds);
  const materials = post.materials.map((m) =>
    m.sourceInsightId && wanted.has(m.sourceInsightId) ? { ...m, usedInBody: true } : m,
  );
  const attached = new Set(materials.map((m) => m.sourceInsightId).filter(Boolean));
  for (const insight of state.insights) {
    if (!wanted.has(insight.id) || attached.has(insight.id)) continue;
    materials.push({
      id: newMaterialId(),
      summary: insight.summary,
      polished: insight.polished,
      sourceInsightId: insight.id,
      usedInBody: true,
    });
  }
  const next = updatePost(state, postId, { materials });
  return {
    ...next,
    insights: next.insights.map((i) =>
      wanted.has(i.id) && !i.assignedPostIds.includes(postId)
        ? { ...i, assignedPostIds: [...i.assignedPostIds, postId] }
        : i,
    ),
  };
}

export function postsByWeek(state: AppState): Map<number, CalendarPost[]> {
  const map = new Map<number, CalendarPost[]>();
  for (const p of state.posts) {
    const list = map.get(p.week) ?? [];
    list.push(p);
    map.set(p.week, list);
  }
  return map;
}

export function calendarView(state: AppState): YearCalendar {
  const byWeek = postsByWeek(state);
  const weeks = Array.from(byWeek.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([week, posts]) => ({
      week,
      weekStart: posts[0]?.weekStart ?? state.calendarStart,
      phase: posts[0]?.phase ?? 1,
      postsPerWeek:
        state.weekMeta.find((w) => w.week === week)?.postsPerWeek ??
        posts.length,
      posts: posts.sort((a, b) => a.indexInWeek - b.indexInWeek),
    }));
  return {
    startDate: state.calendarStart,
    weeks,
    posts: state.posts,
  };
}
