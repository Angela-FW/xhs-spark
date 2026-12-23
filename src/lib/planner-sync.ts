import {
  type AppState,
  type ChatMessage,
  type FeedbackEntry,
  type InsightCard,
  type NoteCollection,
  type PersonaWorkspace,
  MAX_NOTE_COLLECTIONS,
  assignDiarySeries,
  ensureInitialNotes,
  plannerSubstanceScore,
  rollUnpublishedSchedule,
  savePostDraft,
  syncActiveWorkspace,
} from "@/lib/store";
import { MAX_SAVED_PERSONAS } from "@/lib/persona";
import type { CalendarPost, PostDraft } from "@/lib/year-calendar";

export type PlannerSyncPlan = {
  /** Paint this snapshot on load / quiet pull. Null = local already matches. */
  applyLocal: AppState | null;
  /** Upload when cloud is missing this snapshot. */
  upload: AppState | null;
};

/** Compare notes/personas without volatile schedule fields. */
export function syncFingerprint(state: AppState): string {
  const flushed = syncActiveWorkspace(state);
  const workspaces = flushed.workspaces
    .map((ws) => ({
      id: ws.id,
      label: ws.label,
      preset: ws.persona.presetId,
      name: ws.persona.name,
      posts: [...ws.posts]
        .sort((a, b) => a.week - b.week || a.indexInWeek - b.indexInWeek || a.id.localeCompare(b.id))
        .map((p) => ({
          id: p.id,
          week: p.week,
          indexInWeek: p.indexInWeek,
          status: p.status,
          titleHint: p.titleHint,
          body: p.draft?.body ?? "",
          titles: p.draft?.titles ?? [],
          titleIndex: p.draft?.titleIndex ?? 0,
          extra: p.draft?.extra ?? "",
          hasCover: Boolean(p.draft?.hasCover),
          coverUpdatedAt: p.draft?.coverUpdatedAt ?? "",
          coverPrompt: p.draft?.coverPrompt ?? "",
          userEdited: Boolean(p.draft?.userEdited),
          editedAt: p.draft?.editedAt ?? "",
          materials: p.materials?.length ?? 0,
          publishedAt: p.publishedAt ?? "",
          collectionId: p.collectionId ?? "",
        })),
      collections: [...(ws.collections ?? [])]
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((c) => ({ id: c.id, name: c.name, updatedAt: c.updatedAt })),
      deletedCollectionIds: [...(ws.deletedCollectionIds ?? [])].sort(),
      insights: [...(ws.insights ?? [])]
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((i) => ({
          id: i.id,
          raw: i.raw,
          polished: i.polished,
        })),
      deletedInsightIds: [...(ws.deletedInsightIds ?? [])].sort(),
      deletedPostIds: [...(ws.deletedPostIds ?? [])].sort(),
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  return JSON.stringify({
    active: flushed.activeWorkspaceId,
    workspaces,
  });
}

function statusRank(status: CalendarPost["status"]): number {
  if (status === "published") return 2;
  if (status === "drafted") return 1;
  return 0;
}

function postWeight(p: CalendarPost): number {
  const body = p.draft?.body?.trim().length ?? 0;
  const extra = p.draft?.extra?.trim().length ?? 0;
  const coverPrompt = p.draft?.coverPrompt?.trim().length ?? 0;
  return (
    statusRank(p.status) * 10_000 +
    (p.materials?.length ?? 0) * 40 +
    body +
    extra +
    coverPrompt
  );
}

function pickLongerText(a?: string, b?: string): string | undefined {
  const left = a?.trim() ?? "";
  const right = b?.trim() ?? "";
  if (!left) return right || undefined;
  if (!right) return left || undefined;
  return left.length >= right.length ? left : right;
}

function pickLaterIso(a?: string, b?: string): string | undefined {
  const left = a?.trim() ?? "";
  const right = b?.trim() ?? "";
  if (!left) return right || undefined;
  if (!right) return left || undefined;
  return left >= right ? left : right;
}

function mergeDrafts(a?: PostDraft, b?: PostDraft): PostDraft | undefined {
  if (!a) return b;
  if (!b) return a;
  const aAt = a.editedAt?.trim() ?? "";
  const bAt = b.editedAt?.trim() ?? "";
  // A saved stamp beats length. A longer stale phone copy must not replace
  // a shorter note that was saved later on another device.
  if (aAt || bAt) {
    const primary = aAt === bAt
      ? ((a.body?.trim().length ?? 0) >= (b.body?.trim().length ?? 0) ? a : b)
      : aAt > bAt
        ? a
        : b;
    const coverUpdatedAt = pickLaterIso(a.coverUpdatedAt, b.coverUpdatedAt);
    const coverSource =
      coverUpdatedAt && coverUpdatedAt === (b.coverUpdatedAt ?? "") ? b : a;
    return {
      ...primary,
      hasCover: coverUpdatedAt ? coverSource.hasCover : Boolean(a.hasCover || b.hasCover),
      coverUpdatedAt,
      coverPrompt: primary.coverPrompt,
    };
  }
  const aBody = a.body?.trim().length ?? 0;
  const bBody = b.body?.trim().length ?? 0;
  const primary = aBody >= bBody ? a : b;
  const aTitles = a.titles?.filter((t) => t.trim()).length ?? 0;
  const bTitles = b.titles?.filter((t) => t.trim()).length ?? 0;
  const titlesSource = aTitles >= bTitles ? a : b;
  return {
    ...primary,
    titles: titlesSource.titles?.length ? titlesSource.titles : primary.titles,
    titleIndex: titlesSource.titles?.length
      ? titlesSource.titleIndex
      : primary.titleIndex,
    extra: pickLongerText(a.extra, b.extra),
    coverPrompt: pickLongerText(a.coverPrompt, b.coverPrompt),
    hasCover: Boolean(a.hasCover || b.hasCover),
    coverUpdatedAt: pickLaterIso(a.coverUpdatedAt, b.coverUpdatedAt),
    userEdited: Boolean(a.userEdited || b.userEdited),
  };
}

function mergeCollectionFields(
  a: CalendarPost,
  b: CalendarPost,
): Pick<CalendarPost, "collectionId" | "collectionSetAt"> {
  const aAt = a.collectionSetAt ?? "";
  const bAt = b.collectionSetAt ?? "";
  if (aAt || bAt) {
    const pick = aAt >= bAt ? a : b;
    return {
      collectionId: pick.collectionId,
      collectionSetAt: pick.collectionSetAt,
    };
  }
  const collectionId = a.collectionId || b.collectionId;
  return collectionId ? { collectionId } : {};
}

function richerPost(a: CalendarPost, b: CalendarPost): CalendarPost {
  const winner = postWeight(a) >= postWeight(b) ? a : b;
  const other = winner === a ? b : a;
  const draft = mergeDrafts(winner.draft, other.draft);
  return {
    ...winner,
    ...mergeCollectionFields(a, b),
    titleHint: draft?.editedAt ? draft.titles[draft.titleIndex]?.trim() || winner.titleHint : winner.titleHint,
    draft,
  };
}

const MAX_DELETED_COLLECTION_IDS = 200;

function mergeDeletedCollectionIds(remote: string[], local: string[]): string[] {
  return [...new Set([...local, ...remote])].slice(0, MAX_DELETED_COLLECTION_IDS);
}

function mergeNoteCollections(
  remote: NoteCollection[],
  local: NoteCollection[],
  deleted: Set<string>,
): NoteCollection[] {
  const map = new Map<string, NoteCollection>();
  for (const list of [remote, local]) {
    for (const item of list) {
      if (!item?.id || deleted.has(item.id)) continue;
      const prev = map.get(item.id);
      const stamp = item.updatedAt || item.createdAt || "";
      const prevStamp = prev ? prev.updatedAt || prev.createdAt || "" : "";
      if (!prev || stamp >= prevStamp) map.set(item.id, item);
    }
  }
  return [...map.values()]
    .sort(
      (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
    )
    .slice(0, MAX_NOTE_COLLECTIONS);
}

function mergeById<T extends { id: string }>(left: T[], right: T[]): T[] {
  const map = new Map<string, T>();
  for (const item of left) map.set(item.id, item);
  for (const item of right) {
    if (!map.has(item.id)) map.set(item.id, item);
  }
  return [...map.values()];
}

function mergePostLists(
  remote: CalendarPost[],
  local: CalendarPost[],
  deleted: Set<string>,
): CalendarPost[] {
  const result = new Map<string, CalendarPost>();
  const slotOwner = new Map<string, string>();

  function absorb(post: CalendarPost, allowNew: boolean) {
    const slot = `${post.week}:${post.indexInWeek}`;
    const existing = result.get(post.id);
    if (existing) {
      result.set(post.id, richerPost(existing, post));
      return;
    }
    const ownerId = slotOwner.get(slot);
    if (ownerId && ownerId !== post.id) {
      const occupant = result.get(ownerId);
      if (occupant) {
        const merged = richerPost(occupant, post);
        result.set(ownerId, {
          ...merged,
          id: ownerId,
          week: occupant.week,
          indexInWeek: occupant.indexInWeek,
          weekStart: occupant.weekStart,
        });
        return;
      }
    }
    if (!allowNew) return;
    result.set(post.id, post);
    if (!slotOwner.has(slot)) slotOwner.set(slot, post.id);
  }

  for (const post of remote) {
    if (!deleted.has(post.id)) absorb(post, true);
  }
  for (const post of local) {
    if (!deleted.has(post.id)) absorb(post, postWeight(post) > 0);
  }
  return [...result.values()].sort(
    (a, b) => a.week - b.week || a.indexInWeek - b.indexInWeek,
  );
}

function mergeWeekMeta(
  remote: { week: number; postsPerWeek: number }[],
  local: { week: number; postsPerWeek: number }[],
  posts: CalendarPost[],
): { week: number; postsPerWeek: number }[] {
  const weeks = new Set(posts.map((p) => p.week));
  const byWeek = new Map<number, { week: number; postsPerWeek: number }>();
  for (const row of remote) {
    if (weeks.has(row.week)) byWeek.set(row.week, row);
  }
  for (const row of local) {
    if (weeks.has(row.week) && !byWeek.has(row.week)) byWeek.set(row.week, row);
  }
  for (const week of weeks) {
    if (byWeek.has(week)) continue;
    byWeek.set(week, {
      week,
      postsPerWeek: posts.filter((p) => p.week === week).length,
    });
  }
  return [...byWeek.values()].sort((a, b) => a.week - b.week);
}

function remapLocalWorkspaces(
  local: PersonaWorkspace[],
  remote: PersonaWorkspace[],
): PersonaWorkspace[] {
  const claimed = new Set<string>();
  return local.map((lw) => {
    if (remote.some((rw) => rw.id === lw.id)) {
      claimed.add(lw.id);
      return lw;
    }
    const match = remote.find(
      (rw) =>
        !claimed.has(rw.id) &&
        rw.persona.presetId === lw.persona.presetId &&
        !local.some((x) => x.id === rw.id),
    );
    if (!match) return lw;
    claimed.add(match.id);
    return { ...lw, id: match.id };
  });
}

function mergeInsightLists(
  remote: InsightCard[],
  local: InsightCard[],
  deletedInsightIds: string[],
): InsightCard[] {
  const deleted = new Set(deletedInsightIds);
  return mergeById<InsightCard>(remote, local).filter((i) => !deleted.has(i.id));
}

function mergeDeletedInsightIds(remote: string[], local: string[]): string[] {
  // Keep newest-first union; cap matches store.rememberDeletedInsightId.
  return [...new Set([...local, ...remote])].slice(0, 500);
}

/**
 * A cloud snapshot computed before a click must not bring those inspirations
 * or collections back. Tombstones on `latest` win, including ones only on the
 * active mirror.
 */
export function preserveInsightDeletions(incoming: AppState, latest: AppState): AppState {
  const latestFlushed = syncActiveWorkspace(latest);
  const incomingFlushed = syncActiveWorkspace(incoming);
  const extra = new Map<string, string[]>();
  const extraCollections = new Map<string, string[]>();
  const extraPosts = new Map<string, string[]>();
  for (const ws of latestFlushed.workspaces) {
    extra.set(ws.id, [...(ws.deletedInsightIds ?? [])]);
    extraCollections.set(ws.id, [...(ws.deletedCollectionIds ?? [])]);
    extraPosts.set(ws.id, [...(ws.deletedPostIds ?? [])]);
  }
  if (latestFlushed.activeWorkspaceId && latestFlushed.deletedInsightIds?.length) {
    const id = latestFlushed.activeWorkspaceId;
    extra.set(id, [...(extra.get(id) ?? []), ...latestFlushed.deletedInsightIds]);
  }
  if (latestFlushed.activeWorkspaceId && latestFlushed.deletedCollectionIds?.length) {
    const id = latestFlushed.activeWorkspaceId;
    extraCollections.set(id, [
      ...(extraCollections.get(id) ?? []),
      ...latestFlushed.deletedCollectionIds,
    ]);
  }
  if (latestFlushed.activeWorkspaceId && latestFlushed.deletedPostIds?.length) {
    const id = latestFlushed.activeWorkspaceId;
    extraPosts.set(id, [...(extraPosts.get(id) ?? []), ...latestFlushed.deletedPostIds]);
  }
  const workspaces = incomingFlushed.workspaces.map((ws) => {
    const deletedInsightIds = mergeDeletedInsightIds(
      extra.get(ws.id) ?? [],
      ws.deletedInsightIds ?? [],
    );
    const deleted = new Set(deletedInsightIds);
    const deletedCollectionIds = mergeDeletedCollectionIds(
      extraCollections.get(ws.id) ?? [],
      ws.deletedCollectionIds ?? [],
    );
    const deletedCollections = new Set(deletedCollectionIds);
    const collections = (ws.collections ?? []).filter(
      (c) => !deletedCollections.has(c.id),
    );
    const live = new Set(collections.map((c) => c.id));
    const deletedPostIds = mergeDeletedInsightIds(
      extraPosts.get(ws.id) ?? [],
      ws.deletedPostIds ?? [],
    );
    const deletedPosts = new Set(deletedPostIds);
    return {
      ...ws,
      deletedInsightIds,
      insights: (ws.insights ?? []).filter((i) => !deleted.has(String(i.id))),
      deletedCollectionIds,
      deletedPostIds,
      collections,
      posts: ws.posts
        .filter((post) => !deletedPosts.has(post.id))
        .map((post) =>
          post.collectionId && !live.has(post.collectionId)
            ? { ...post, collectionId: undefined }
            : post,
        ),
    };
  });
  const active =
    workspaces.find((w) => w.id === incomingFlushed.activeWorkspaceId) ?? null;
  const mirrored: AppState = active
    ? {
        ...incomingFlushed,
        workspaces,
        insights: active.insights,
        deletedInsightIds: active.deletedInsightIds,
        deletedPostIds: active.deletedPostIds,
        collections: active.collections,
        deletedCollectionIds: active.deletedCollectionIds,
        posts: active.posts,
      }
    : { ...incomingFlushed, workspaces };
  return syncActiveWorkspace(mirrored);
}

function mergeWorkspace(remote: PersonaWorkspace, local: PersonaWorkspace): PersonaWorkspace {
  const deletedCollectionIds = mergeDeletedCollectionIds(
    remote.deletedCollectionIds ?? [],
    local.deletedCollectionIds ?? [],
  );
  const deletedCols = new Set(deletedCollectionIds);
  const collections = mergeNoteCollections(
    remote.collections ?? [],
    local.collections ?? [],
    deletedCols,
  );
  const liveCollections = new Set(collections.map((c) => c.id));
  const deletedPostIds = mergeDeletedInsightIds(
    remote.deletedPostIds ?? [],
    local.deletedPostIds ?? [],
  );
  const posts = mergePostLists(
    remote.posts,
    local.posts,
    new Set(deletedPostIds),
  ).map((post) =>
    post.collectionId && !liveCollections.has(post.collectionId)
      ? { ...post, collectionId: undefined }
      : post,
  );
  const deletedInsightIds = mergeDeletedInsightIds(
    remote.deletedInsightIds ?? [],
    local.deletedInsightIds ?? [],
  );
  const insights = mergeInsightLists(
    remote.insights ?? [],
    local.insights ?? [],
    deletedInsightIds,
  );
  const feedback = mergeById<FeedbackEntry>(remote.feedback ?? [], local.feedback ?? []);
  const snapshots = mergeById(remote.snapshots ?? [], local.snapshots ?? []);
  const chat = mergeById<ChatMessage>(remote.chat ?? [], local.chat ?? []).sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt),
  );
  const weekMeta = mergeWeekMeta(remote.weekMeta, local.weekMeta, posts);
  const localRicher = plannerSubstanceScore({
    version: 4,
    activeWorkspaceId: local.id,
    workspaces: [local],
    persona: local.persona,
    calendarStart: local.calendarStart,
    scheduleAsOf: local.scheduleAsOf,
    posts: local.posts,
    weekMeta: local.weekMeta,
    insights: local.insights,
    deletedInsightIds: local.deletedInsightIds ?? [],
    deletedPostIds: local.deletedPostIds ?? [],
    collections: local.collections ?? [],
    deletedCollectionIds: local.deletedCollectionIds ?? [],
    feedback: local.feedback,
    weights: local.weights,
    pending: local.pending,
    snapshots: local.snapshots,
    chat: local.chat,
    selectedPostId: local.selectedPostId,
  }) >= plannerSubstanceScore({
    version: 4,
    activeWorkspaceId: remote.id,
    workspaces: [remote],
    persona: remote.persona,
    calendarStart: remote.calendarStart,
    scheduleAsOf: remote.scheduleAsOf,
    posts: remote.posts,
    weekMeta: remote.weekMeta,
    insights: remote.insights,
    deletedInsightIds: remote.deletedInsightIds ?? [],
    deletedPostIds: remote.deletedPostIds ?? [],
    collections: remote.collections ?? [],
    deletedCollectionIds: remote.deletedCollectionIds ?? [],
    feedback: remote.feedback,
    weights: remote.weights,
    pending: remote.pending,
    snapshots: remote.snapshots,
    chat: remote.chat,
    selectedPostId: remote.selectedPostId,
  });
  const selected =
    (localRicher ? local.selectedPostId : remote.selectedPostId) &&
    posts.some((p) => p.id === (localRicher ? local.selectedPostId : remote.selectedPostId))
      ? (localRicher ? local.selectedPostId : remote.selectedPostId)
      : (posts.find((p) => p.id === local.selectedPostId)?.id ??
        posts.find((p) => p.id === remote.selectedPostId)?.id ??
        posts[0]?.id ??
        null);
  return {
    ...(localRicher ? local : remote),
    id: remote.id,
    posts,
    insights,
    deletedInsightIds,
    deletedPostIds,
    collections,
    deletedCollectionIds,
    feedback,
    snapshots,
    chat,
    weekMeta,
    selectedPostId: selected,
    updatedAt:
      local.updatedAt > remote.updatedAt ? local.updatedAt : remote.updatedAt,
  };
}

/** Overlay local edits onto cloud workspaces. Cloud note count stays canonical. */
export function mergePlannerStates(local: AppState, remote: AppState): AppState {
  const localFlushed = syncActiveWorkspace(local);
  const remoteFlushed = syncActiveWorkspace(remote);
  const remappedLocal = remapLocalWorkspaces(
    localFlushed.workspaces,
    remoteFlushed.workspaces,
  );
  const byId = new Map<string, PersonaWorkspace>();
  for (const ws of remoteFlushed.workspaces) byId.set(ws.id, ws);
  for (const ws of remappedLocal) {
    const prev = byId.get(ws.id);
    byId.set(ws.id, prev ? mergeWorkspace(prev, ws) : ws);
  }
  const workspaces = [...byId.values()]
    .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))
    .slice(0, MAX_SAVED_PERSONAS);
  const remappedActive =
    remappedLocal.find(
      (w, i) => localFlushed.workspaces[i]?.id === localFlushed.activeWorkspaceId,
    )?.id ?? localFlushed.activeWorkspaceId;
  const activeId =
    (remappedActive && workspaces.some((w) => w.id === remappedActive)
      ? remappedActive
      : null) ||
    (remoteFlushed.activeWorkspaceId &&
    workspaces.some((w) => w.id === remoteFlushed.activeWorkspaceId)
      ? remoteFlushed.activeWorkspaceId
      : null) ||
    workspaces[0]?.id ||
    null;
  const active = workspaces.find((w) => w.id === activeId);
  const keepSelected =
    (localFlushed.selectedPostId &&
    active?.posts.some((p) => p.id === localFlushed.selectedPostId)
      ? localFlushed.selectedPostId
      : null) ||
    active?.selectedPostId ||
    active?.posts[0]?.id ||
    null;
  const nextActive = active
    ? { ...active, selectedPostId: keepSelected }
    : null;
  const nextWorkspaces = nextActive
    ? workspaces.map((w) => (w.id === nextActive.id ? nextActive : w))
    : workspaces;
  const next: AppState = {
    version: 4,
    activeWorkspaceId: activeId,
    workspaces: nextWorkspaces,
    persona: nextActive?.persona ?? remoteFlushed.persona,
    calendarStart: nextActive?.calendarStart ?? remoteFlushed.calendarStart,
    scheduleAsOf: nextActive?.scheduleAsOf ?? remoteFlushed.scheduleAsOf,
    posts: nextActive?.posts ?? [],
    weekMeta: nextActive?.weekMeta ?? [],
    insights: nextActive?.insights ?? [],
    deletedInsightIds: nextActive?.deletedInsightIds ?? [],
    deletedPostIds: nextActive?.deletedPostIds ?? [],
    collections: nextActive?.collections ?? [],
    deletedCollectionIds: nextActive?.deletedCollectionIds ?? [],
    feedback: nextActive?.feedback ?? [],
    weights: nextActive?.weights ?? remoteFlushed.weights,
    pending: remoteFlushed.pending ?? localFlushed.pending,
    snapshots: nextActive?.snapshots ?? [],
    chat: nextActive?.chat ?? [],
    selectedPostId: keepSelected,
  };
  return assignDiarySeries(rollUnpublishedSchedule(ensureInitialNotes(next)));
}

/**
 * Merge local + cloud, then paint / upload whichever side is missing the union.
 */
export function resolvePlannerSync(
  local: AppState,
  remote: AppState | null,
): PlannerSyncPlan {
  const localFlushed = syncActiveWorkspace(local);
  const localScore = plannerSubstanceScore(localFlushed);
  const remoteFlushed = remote ? syncActiveWorkspace(remote) : null;

  if (!remoteFlushed) {
    return {
      applyLocal: null,
      upload: localScore > 0 ? localFlushed : null,
    };
  }

  const merged = mergePlannerStates(localFlushed, remoteFlushed);
  const mergedFp = syncFingerprint(merged);
  const localFp = syncFingerprint(localFlushed);
  const remoteFp = syncFingerprint(remoteFlushed);
  return {
    applyLocal: mergedFp === localFp ? null : merged,
    upload: mergedFp === remoteFp ? null : merged,
  };
}

/** In-progress generate panel text. Wins over longer cloud copies of the same note. */
export type OpenEditorSnapshot = {
  postId: string;
  /** True only while this device has keystrokes not yet written to the store. */
  dirty?: boolean;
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
  };
};

let readOpenEditor: (() => OpenEditorSnapshot | null) | null = null;

export function registerOpenEditor(
  read: (() => OpenEditorSnapshot | null) | null,
) {
  readOpenEditor = read;
}

export function readOpenEditorDraft(): OpenEditorSnapshot | null {
  return readOpenEditor?.() ?? null;
}

/**
 * Keep unsaved keystrokes on the note currently on screen. Just having the
 * note open must not upload that copy over a newer save from another device.
 */
export function sealPlannerSyncPlan(
  plan: PlannerSyncPlan,
  local: AppState,
  remoteFingerprint: string,
  open: OpenEditorSnapshot | null,
): PlannerSyncPlan {
  if (!open?.dirty) return plan;
  const deletedPosts = new Set(local.deletedPostIds ?? []);
  if (deletedPosts.has(open.postId)) return plan;
  const painted = savePostDraft(plan.applyLocal ?? local, open.postId, open.draft);
  const uploaded = savePostDraft(plan.upload ?? painted, open.postId, open.draft);
  const paintedFp = syncFingerprint(painted);
  const uploadedFp = syncFingerprint(uploaded);
  return {
    applyLocal: paintedFp === syncFingerprint(local) ? null : painted,
    upload:
      remoteFingerprint && uploadedFp === remoteFingerprint ? null : uploaded,
  };
}
