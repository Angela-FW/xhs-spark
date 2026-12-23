"use client";

import { useMemo, useRef, useState } from "react";
import { useAppStore } from "@/components/app-store";
import { useAuth } from "@/components/auth-provider";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { PersonaStamp } from "@/components/sketchbook-art";
import { SwipeDeleteRow } from "@/components/swipe-delete-row";
import { pillarLabel } from "@/lib/persona";
import {
  mondayOfContainingWeek,
  weekStartForWeek,
  type CalendarPost,
} from "@/lib/year-calendar";
import { Button } from "@/components/ui/button";

const PUBLISHED_FOLD_AFTER = 5;

type WeekGroup = {
  key: string;
  week: number;
  published: boolean;
  posts: CalendarPost[];
};

function compareCalendarPosts(a: CalendarPost, b: CalendarPost): number {
  const aPublished = a.status === "published";
  const bPublished = b.status === "published";
  if (aPublished !== bPublished) return aPublished ? -1 : 1;
  if (aPublished) {
    const byDate = (a.publishedAt || "").localeCompare(b.publishedAt || "");
    if (byDate) return byDate;
  }
  return a.indexInWeek - b.indexInWeek;
}

function groupWeeks(posts: CalendarPost[], published: boolean): WeekGroup[] {
  const map = new Map<number, CalendarPost[]>();
  for (const post of posts) {
    if ((post.status === "published") !== published) continue;
    const list = map.get(post.week) ?? [];
    list.push(post);
    map.set(post.week, list);
  }
  const stamp = (group: CalendarPost[]) => {
    const values = group
      .map((post) => (published ? post.publishedAt : post.weekStart) || "")
      .filter(Boolean)
      .sort();
    return values[0] ?? "";
  };
  return Array.from(map.entries())
    .sort((a, b) => {
      const byDate = stamp(a[1]).localeCompare(stamp(b[1]));
      if (byDate) return byDate;
      return a[0] - b[0];
    })
    .map(([week, group]) => ({
      key: `${published ? "published" : "open"}-${week}`,
      week,
      published,
      posts: group,
    }));
}

function earliestOpenPost(posts: CalendarPost[]): CalendarPost | null {
  const open = posts.filter((post) => post.status !== "published");
  const drafted = open.filter((post) => post.status === "drafted");
  const pool = (drafted.length ? drafted : open).slice().sort((a, b) => {
    const byWeek = (a.weekStart || "").localeCompare(b.weekStart || "");
    if (byWeek) return byWeek;
    if (a.week !== b.week) return a.week - b.week;
    return a.indexInWeek - b.indexInWeek;
  });
  return pool[0] ?? null;
}

function statusLabel(post: CalendarPost): string {
  if (post.status === "published") {
    return post.publishedAt ? `已发布 ${post.publishedAt}` : "已发布";
  }
  return post.status === "drafted" ? "已起草" : "待写";
}

function actionLabel(post: CalendarPost): string {
  if (post.status === "published") return "查看";
  return post.status === "drafted" ? "继续" : "生成";
}

/** Same hit area for 继续 / 生成 / 查看, on the week rows and the next-up row. */
const NOTE_ACTION =
  "h-8 min-w-16 rounded-full px-3.5 text-xs font-medium";

export function CalendarBoard({
  onOpenGenerate,
}: {
  onOpenGenerate: (postId: string) => void;
}) {
  const { state, setSelectedPostId, generateMoreWeek, planningWeek, deletePost } =
    useAppStore();
  const collectionName = new Map(
    (state.collections ?? []).map((collection) => [collection.id, collection.name]),
  );
  const { requireAuth } = useAuth();
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [publishedOpen, setPublishedOpen] = useState(false);
  const archiveRef = useRef<HTMLElement>(null);

  const publishedWeeks = useMemo(
    () => groupWeeks(state.posts, true),
    [state.posts],
  );
  const openWeeks = useMemo(
    () => groupWeeks(state.posts, false),
    [state.posts],
  );
  const publishedCount = publishedWeeks.reduce(
    (count, group) => count + group.posts.length,
    0,
  );
  const foldable = publishedCount > PUBLISHED_FOLD_AFTER;
  const showPublishedList = publishedCount > 0 && (!foldable || publishedOpen);
  const nextPost = useMemo(
    () => earliestOpenPost(state.posts),
    [state.posts],
  );
  const visibleOpenWeeks = useMemo(() => {
    if (!nextPost || (foldable && publishedOpen)) return openWeeks;
    return openWeeks
      .map((group) => ({
        ...group,
        posts: group.posts.filter((post) => post.id !== nextPost.id),
      }))
      .filter((group) => group.posts.length > 0);
  }, [foldable, nextPost, openWeeks, publishedOpen]);

  function weekDateFor(group: WeekGroup): string {
    if (group.published) {
      const publishedMonday = group.posts
        .map((post) => post.publishedAt)
        .filter((date): date is string => Boolean(date))
        .sort()[0];
      if (publishedMonday) return mondayOfContainingWeek(publishedMonday);
    }
    return (
      group.posts
        .map((post) => post.weekStart)
        .filter(Boolean)
        .sort()[0] ?? weekStartForWeek(state.calendarStart, group.week)
    );
  }

  async function openNote(post: CalendarPost) {
    if (post.status !== "published" && !(await requireAuth())) return;
    onOpenGenerate(post.id);
  }

  function togglePublished(open: boolean) {
    setPublishedOpen(open);
    if (!open) {
      archiveRef.current?.scrollIntoView({ block: "start" });
    }
  }

  function renderNote(post: CalendarPost) {
    const selected = state.selectedPostId === post.id;
    const seriesName = post.collectionId
      ? collectionName.get(post.collectionId)
      : undefined;
    const materialHint = post.materials.length
      ? `素材 ${post.materials.length}`
      : "";
    const published = post.status === "published";
    const actionClass = published
      ? "border-[var(--ink)]/20 bg-white/70"
      : "bg-[var(--coral)] text-white hover:bg-[var(--coral-deep)]";
    return (
      <li key={post.id} className="h-full">
        <SwipeDeleteRow onDelete={() => setPendingDeleteId(post.id)}>
          <div
            className={`flex h-full flex-col px-1 py-3 transition ${
              selected ? "bg-[var(--coral)]/6" : "hover:bg-white/50"
            }`}
          >
            <div className="flex w-full flex-1 items-start gap-3">
              <button
                type="button"
                onClick={() => setSelectedPostId(post.id)}
                className="min-w-0 flex-1 text-left"
              >
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--coral)]">
                  <span>{post.lane || pillarLabel(post.pillar)}</span>
                  {post.lane ? null : (
                    <span className="text-[var(--ink-soft)]">
                      {post.format === "tips"
                        ? "干货"
                        : post.format === "emotion"
                          ? "情绪"
                          : "故事"}
                    </span>
                  )}
                  <span className="text-[var(--ink-soft)]">{statusLabel(post)}</span>
                  {post.status !== "published" && post.plannedFor ? (
                    <span className="text-[var(--ink-soft)]">{post.plannedFor.slice(5)}</span>
                  ) : null}
                </div>
                <p className="mt-1 text-sm font-medium text-[var(--ink)]">
                  {post.titleHint}
                </p>
                {seriesName ? (
                  <p className="mt-0.5 text-xs leading-5 text-[var(--coral-deep)]">
                    合集 · {seriesName}
                  </p>
                ) : null}
                {materialHint ? (
                  <p className="mt-0.5 text-xs leading-5 text-[var(--ink-soft)]">
                    {materialHint}
                  </p>
                ) : null}
              </button>
              <Button
                type="button"
                variant={published ? "outline" : "default"}
                className={`mt-0.5 shrink-0 ${NOTE_ACTION} ${actionClass}`}
                onClick={() => void openNote(post)}
              >
                {actionLabel(post)}
              </Button>
            </div>
          </div>
        </SwipeDeleteRow>
      </li>
    );
  }

  function renderWeek(group: WeekGroup, showGenerateMore: boolean) {
    const weekDate = weekDateFor(group);
    return (
      <section id={`week-${group.key}`} className="studio-shell rounded-2xl p-4 sm:p-5">
        <div className="mb-1 flex flex-wrap items-baseline gap-2 border-b border-dashed border-[var(--line-strong)] pb-2">
          <h3 className="font-display text-base text-[var(--ink)]">
            <span className="ink-underline">第 {group.week} 周</span>
          </h3>
          <span className="text-xs text-[var(--ink-soft)]">{weekDate}</span>
        </div>
        <ul className="divide-y divide-dashed divide-[var(--line)]">
          {group.posts
            .slice()
            .sort(compareCalendarPosts)
            .map((post) => renderNote(post))}
        </ul>
        {showGenerateMore ? (
          <div className="mt-4 flex justify-center">
            <Button
              type="button"
              variant="outline"
              className="h-9 rounded-full border-[var(--ink)]/20 bg-white/70 px-4"
              disabled={planningWeek}
              onClick={() => generateMoreWeek()}
            >
              {planningWeek ? "正在按人设排下一周…" : "生成下一周"}
            </Button>
          </div>
        ) : null}
      </section>
    );
  }

  function renderNext() {
    if (!nextPost) return null;
    const label = actionLabel(nextPost);
    return (
      <SwipeDeleteRow onDelete={() => setPendingDeleteId(nextPost.id)}>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-[1.5px] border-[var(--coral)]/80 bg-[#fffdf9] p-4 shadow-[0_2.5px_0_rgba(95,129,100,0.2)]">
          <div className="min-w-0 flex-1">
            <p className="text-xs text-[var(--coral)]">
              下一篇 · {nextPost.status === "drafted" ? "已起草" : "待写"} · 第{" "}
              {nextPost.week} 周
              {nextPost.plannedFor ? ` · ${nextPost.plannedFor.slice(5)}` : ""}
            </p>
            <p className="font-display mt-1 text-lg font-medium text-[var(--ink)]">
              {nextPost.titleHint}
            </p>
          </div>
          <Button
            type="button"
            className={`mt-3 w-full bg-[var(--coral)] text-white hover:bg-[var(--coral-deep)] sm:mt-0 sm:w-auto ${NOTE_ACTION}`}
            onClick={() => void openNote(nextPost)}
          >
            {label}
          </Button>
        </div>
      </SwipeDeleteRow>
    );
  }

  const nextInWeekList = visibleOpenWeeks.some((group) =>
    group.posts.some((post) => post.id === nextPost?.id),
  );
  const frontierOnLastWeek = visibleOpenWeeks.length > 0;
  const openCount = state.posts.length - publishedCount;
  const activeWorkspaceLabel =
    state.workspaces.find((w) => w.id === state.activeWorkspaceId)?.label ||
    state.persona.name ||
    "我的手账";

  return (
    <div className="space-y-5">
      <div className="studio-shell flex items-center gap-3.5 rounded-2xl px-4 py-3.5 sm:gap-4 sm:px-5">
        <PersonaStamp presetId={state.persona.presetId} size="lg" tape />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
            <h2 className="font-display text-lg text-[var(--ink)]">
              <span className="ink-underline">{activeWorkspaceLabel}</span>
            </h2>
            <span className="text-xs text-[var(--ink-soft)]">
              已发 {publishedCount} 篇 · 待写 {openCount} 篇
            </span>
          </div>
          <p className="mt-1 line-clamp-1 text-xs text-[var(--ink-soft)] sm:text-sm">
            {state.persona.stage || state.persona.background}
          </p>
        </div>
      </div>

      {publishedCount > 0 ? (
        <section ref={archiveRef} aria-label="已发布" className="space-y-3">
          {foldable ? (
            <div className="flex items-center justify-between gap-3 border-b border-[var(--line)] py-3">
              <h2 className="font-display text-base text-[var(--ink)]">
                已发布{" "}
                <span className="text-xs font-normal text-[var(--ink-soft)]">
                  {publishedCount} 篇
                </span>
              </h2>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 rounded-full border-[var(--ink)]/20 bg-white/70 px-3 text-xs"
                aria-expanded={publishedOpen}
                onClick={() => togglePublished(!publishedOpen)}
              >
                {publishedOpen ? "收起" : "展开"}
              </Button>
            </div>
          ) : (
            <h2 className="font-display text-base text-[var(--ink)]">
              已发布{" "}
              <span className="text-xs font-normal text-[var(--ink-soft)]">
                {publishedCount} 篇
              </span>
            </h2>
          )}
          {showPublishedList
            ? publishedWeeks.map((group) => (
                <div key={group.key}>{renderWeek(group, false)}</div>
              ))
            : null}
          {foldable && publishedOpen ? (
            <div className="flex justify-center">
              <Button
                type="button"
                variant="outline"
                className="h-9 rounded-full border-[var(--ink)]/20 bg-white/70 px-4"
                onClick={() => togglePublished(false)}
              >
                收起
              </Button>
            </div>
          ) : null}
        </section>
      ) : null}

      {nextPost || visibleOpenWeeks.length > 0 ? (
        <section aria-label="进行中" className="space-y-3">
          <h2 className="font-display text-base text-[var(--ink)]">进行中</h2>
          {nextPost && !nextInWeekList ? renderNext() : null}
          {visibleOpenWeeks.map((group, index) => (
            <div key={group.key}>
              {renderWeek(
                group,
                frontierOnLastWeek && index === visibleOpenWeeks.length - 1,
              )}
            </div>
          ))}
          {nextPost && visibleOpenWeeks.length === 0 ? (
            <div className="flex justify-center">
              <Button
                type="button"
                variant="outline"
                className="h-9 rounded-full border-[var(--ink)]/20 bg-white/70 px-4"
                disabled={planningWeek}
                onClick={() => generateMoreWeek()}
              >
                {planningWeek ? "正在按人设排下一周…" : "生成下一周"}
              </Button>
            </div>
          ) : null}
        </section>
      ) : publishedCount > 0 ? (
        <div className="flex justify-center">
          <Button
            type="button"
            variant="outline"
            className="h-9 rounded-full border-[var(--ink)]/20 bg-white/70 px-4"
            disabled={planningWeek}
            onClick={() => generateMoreWeek()}
          >
            {planningWeek ? "正在按人设排下一周…" : "生成下一周"}
          </Button>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-3">
          <p className="text-sm text-[var(--ink-soft)]">还没有周计划</p>
          <Button
            type="button"
            variant="outline"
            className="h-9 rounded-full border-[var(--ink)]/20 bg-white/70 px-4"
            disabled={planningWeek}
            onClick={() => generateMoreWeek()}
          >
            {planningWeek ? "正在按人设排下一周…" : "生成下一周"}
          </Button>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(pendingDeleteId)}
        title="确定删除这篇笔记？"
        message={"删除后不可恢复。"}
        confirmLabel="删除"
        cancelLabel="取消"
        danger
        onConfirm={() => {
          if (pendingDeleteId) deletePost(pendingDeleteId);
          setPendingDeleteId(null);
        }}
        onCancel={() => setPendingDeleteId(null)}
      />
    </div>
  );
}
