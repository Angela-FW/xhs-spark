"use client";

import { useMemo, useRef, useState } from "react";
import { useAppStore } from "@/components/app-store";
import { useAuth } from "@/components/auth-provider";
import { ConfirmDialog } from "@/components/confirm-dialog";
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
      ? ""
      : "bg-[var(--coral)] text-white hover:bg-[var(--coral-deep)]";
    return (
      <li key={post.id}>
        <SwipeDeleteRow onDelete={() => setPendingDeleteId(post.id)}>
          <div
            className={`rounded-xl border px-3 py-2.5 transition ${
              selected
                ? "border-[var(--coral)] bg-[var(--coral)]/8"
                : "border-transparent bg-white/60 hover:border-[var(--ink-soft)]/15"
            }`}
          >
            <div className="flex items-start gap-2">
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
              {published ? null : (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  className="mt-0.5 hidden shrink-0 rounded-[8px] sm:inline-flex"
                  onClick={() => setPendingDeleteId(post.id)}
                >
                  删除
                </Button>
              )}
              <Button
                type="button"
                size="xs"
                variant={published ? "outline" : "default"}
                className={`mt-0.5 hidden shrink-0 rounded-[8px] sm:inline-flex ${actionClass}`}
                onClick={() => void openNote(post)}
              >
                {actionLabel(post)}
              </Button>
            </div>
            <div className="mt-3 flex gap-2 sm:hidden">
              {published ? null : (
                <Button
                  type="button"
                  variant="outline"
                  className="h-10 flex-1 rounded-[8px]"
                  onClick={() => setPendingDeleteId(post.id)}
                >
                  删除
                </Button>
              )}
              <Button
                type="button"
                variant={published ? "outline" : "default"}
                className={`h-10 flex-1 rounded-[8px] ${actionClass}`}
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
      <section
        id={`week-${group.key}`}
        className="studio-shell rounded-2xl p-4 sm:p-5"
      >
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h3 className="font-display text-base text-[var(--ink)]">
            第 {group.week} 周
          </h3>
          <span className="text-xs text-[var(--ink-soft)]">{weekDate}</span>
        </div>
        <ul className="grid gap-2 md:grid-cols-2">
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

  function renderNext(compact: boolean) {
    if (!nextPost) return null;
    const label = actionLabel(nextPost);
    return (
      <div
        className={
          compact
            ? "flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--coral)] bg-[var(--paper)] px-3.5 py-2.5 shadow-[0_12px_28px_-22px_rgba(60,30,30,0.45)]"
            : "flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--coral)] bg-[var(--paper)] p-4"
        }
      >
        <div className="min-w-0 flex-1">
          <p className="text-xs text-[var(--coral)]">
            下一篇 · {nextPost.status === "drafted" ? "已起草" : "待写"} · 第{" "}
            {nextPost.week} 周
          </p>
          <p
            className={`mt-1 font-medium text-[var(--ink)] ${
              compact ? "text-sm" : "font-display text-lg"
            }`}
          >
            {nextPost.titleHint}
          </p>
        </div>
        <div className={`flex gap-2 ${compact ? "" : "mt-3 w-full sm:mt-0 sm:w-auto"}`}>
          <Button
            type="button"
            variant="outline"
            className={`rounded-[8px] ${compact ? "h-9 shrink-0" : "h-10 flex-1 sm:flex-none"}`}
            onClick={() => setPendingDeleteId(nextPost.id)}
          >
            删除
          </Button>
          <Button
            type="button"
            className={`rounded-[8px] bg-[var(--coral)] text-white hover:bg-[var(--coral-deep)] ${
              compact ? "h-9 shrink-0" : "h-10 flex-1 sm:flex-none"
            }`}
            onClick={() => void openNote(nextPost)}
          >
            {label}
          </Button>
        </div>
      </div>
    );
  }

  const pinVisible = foldable && publishedOpen && Boolean(nextPost);
  const frontierOnLastWeek = visibleOpenWeeks.length > 0;

  return (
    <div className={`space-y-5 ${pinVisible ? "pb-24 sm:pb-0" : ""}`}>
      {pinVisible ? (
        <div className="fixed inset-x-4 bottom-4 z-20 sm:sticky sm:inset-x-auto sm:bottom-auto sm:top-2">
          {renderNext(true)}
        </div>
      ) : null}

      {publishedCount > 0 ? (
        <section ref={archiveRef} aria-label="已发布" className="space-y-3">
          {foldable ? (
            <div className="studio-shell flex items-center justify-between gap-3 rounded-2xl px-4 py-3">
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
          {nextPost && !pinVisible ? renderNext(false) : null}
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
