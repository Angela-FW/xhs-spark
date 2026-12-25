"use client";

import { useEffect, useState } from "react";
import { Check, FolderPlus } from "lucide-react";
import { useAppStore } from "@/components/app-store";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { earlierNotesInCollection } from "@/lib/collection-series";
import { MAX_COLLECTION_NAME_LENGTH } from "@/lib/store";

function ChoiceMark({ selected }: { selected: boolean }) {
  return (
    <span
      className={`flex size-4 shrink-0 items-center justify-center rounded-full border ${
        selected
          ? "border-[var(--coral)] bg-[var(--coral)] text-white"
          : "border-[var(--ink-soft)]/40 bg-white"
      }`}
    >
      {selected ? <Check className="size-3" /> : null}
    </span>
  );
}

export function CollectionPicker({
  postId,
  onOpenPost,
}: {
  postId: string;
  onOpenPost?: (postId: string) => void;
}) {
  const {
    state,
    createCollection,
    renameCollection,
    deleteCollection,
    setPostCollection,
  } = useAppStore();
  const post = state.posts.find((item) => item.id === postId) ?? null;
  const collections = state.collections ?? [];
  const [draftName, setDraftName] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState(false);

  useEffect(() => {
    setRenaming(false);
    setError(null);
    setPendingDelete(false);
  }, [postId]);

  if (!post) return null;

  const current = collections.find((item) => item.id === post.collectionId) ?? null;
  const earlierCount =
    earlierNotesInCollection(post, state.posts, collections)?.earlier.length ?? 0;
  const members = current
    ? state.posts
        .filter((item) => item.collectionId === current.id)
        .sort((a, b) => a.week - b.week || a.indexInWeek - b.indexInWeek)
    : [];

  function assign(collectionId: string | null) {
    setError(null);
    setRenaming(false);
    setPostCollection(postId, collectionId);
  }

  function onCreate() {
    const result = createCollection(draftName);
    if (result.error || !result.id) {
      setError(result.error ?? "创建失败");
      return;
    }
    setPostCollection(postId, result.id);
    setDraftName("");
    setError(null);
    setRenaming(false);
  }

  function onRename() {
    if (!current) return;
    const result = renameCollection(current.id, renameValue);
    if (result.error) {
      setError(result.error);
      return;
    }
    setRenaming(false);
    setError(null);
  }

  return (
    <section className="studio-shell rounded-2xl p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h4 className="font-display text-base text-[var(--ink)]">
            <span className="ink-underline">合集</span>
          </h4>
          <p className="mt-0.5 text-xs leading-5 text-[var(--ink-soft)]">
            每个人设可以建多个合集，一篇笔记只加入一个。生成正文时，会接着同一合集里更早的笔记写。
          </p>
        </div>
        <p className="text-sm text-[var(--ink)]">
          {current ? current.name : "未加入合集"}
        </p>
      </div>

      <ul className="mt-4 space-y-2" role="listbox" aria-label="选择合集">
        <li>
          <button
            type="button"
            role="option"
            aria-selected={!current}
            onClick={() => assign(null)}
            className={`flex w-full items-center gap-2 rounded-xl border px-3 py-2.5 text-sm ${
              !current
                ? "border-[var(--coral)] bg-[var(--blush)]/45 text-[var(--ink)]"
                : "border-[var(--line)] bg-[#fffdfb] text-[var(--ink)] hover:border-[var(--coral)]/40"
            }`}
          >
            <ChoiceMark selected={!current} />
            <span className="min-w-0 flex-1 text-left">不加入合集</span>
          </button>
        </li>
        {collections.map((collection) => {
          const selected = collection.id === post.collectionId;
          const count = state.posts.filter(
            (item) => item.collectionId === collection.id,
          ).length;
          return (
            <li key={collection.id}>
              <button
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => assign(collection.id)}
                className={`flex w-full items-center gap-2 rounded-xl border px-3 py-2.5 text-sm ${
                  selected
                    ? "border-[var(--coral)] bg-[var(--blush)]/45 text-[var(--ink)]"
                    : "border-[var(--line)] bg-[#fffdfb] text-[var(--ink)] hover:border-[var(--coral)]/40"
                }`}
              >
                <ChoiceMark selected={selected} />
                <span className="min-w-0 flex-1 truncate text-left">
                  {collection.name}
                </span>
                <span className="shrink-0 text-xs text-[var(--ink-soft)]">
                  {count} 篇
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      {current ? (
        <div className="mt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h5 className="text-sm text-[var(--ink)]">
              「{current.name}」里的笔记
            </h5>
            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 rounded-full border-[var(--ink)]/20 bg-white/70 px-3 text-xs"
                onClick={() => {
                  setRenaming((open) => !open);
                  setRenameValue(current.name);
                  setError(null);
                }}
              >
                重命名
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 rounded-full border-[var(--ink)]/20 bg-white/70 px-3 text-xs"
                onClick={() => setPendingDelete(true)}
              >
                删除合集
              </Button>
            </div>
          </div>
          {renaming ? (
            <div className="mt-2 flex flex-col gap-2 sm:flex-row">
              <Input
                value={renameValue}
                maxLength={MAX_COLLECTION_NAME_LENGTH}
                aria-label="合集新名称"
                className="paper-field"
                onChange={(e) => {
                  setRenameValue(e.target.value);
                  setError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    onRename();
                  }
                }}
              />
              <Button
                type="button"
                variant="outline"
                className="h-11 shrink-0 rounded-full border-[var(--ink)]/20 bg-white/70 px-4"
                onClick={onRename}
              >
                保存名称
              </Button>
            </div>
          ) : null}
          <details key={postId} className="group mt-2">
          <summary className="cursor-pointer select-none text-xs text-[var(--ink-soft)] marker:text-[var(--ink-soft)]">
            合集笔记（{members.length} 篇）
            <span className="ml-1 group-open:hidden">· 点击展开</span>
          </summary>
          <p className="mt-2 text-xs text-[var(--ink-soft)]">
            {earlierCount
              ? `按日历顺序。再生成这篇时，会接上前面 ${earlierCount} 篇。`
              : "按日历顺序。之后同一合集的笔记生成时会接着这些内容写。"}
          </p>
          <ol className="mt-2 space-y-1">
            {members.map((item, index) => {
              const isCurrent = item.id === postId;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    disabled={isCurrent || !onOpenPost}
                    onClick={() => onOpenPost?.(item.id)}
                    className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm ${
                      isCurrent
                        ? "bg-[var(--coral)]/10 text-[var(--ink)]"
                        : "text-[var(--ink)] hover:bg-white/70 disabled:hover:bg-transparent"
                    }`}
                  >
                    <span className="w-5 shrink-0 text-xs text-[var(--ink-soft)]">
                      {index + 1}.
                    </span>
                    <span className="min-w-0 flex-1 truncate">{item.titleHint}</span>
                    <span className="shrink-0 text-xs text-[var(--ink-soft)]">
                      {isCurrent ? "当前" : `第${item.week}周`}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
          </details>
        </div>
      ) : (
        <p className="mt-3 text-xs text-[var(--ink-soft)]">
          还没有放进合集。选一个已有合集，或在下面新建。
        </p>
      )}

      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <Input
          value={draftName}
          maxLength={MAX_COLLECTION_NAME_LENGTH}
          aria-label="新合集名称"
          placeholder="新合集名称，最多 12 个字"
          className="paper-field"
          onChange={(e) => {
            setDraftName(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              onCreate();
            }
          }}
        />
        <Button
          type="button"
          variant="outline"
          className="h-11 shrink-0 rounded-full border-[var(--ink)]/20 bg-white/70 px-4"
          disabled={!draftName.trim()}
          onClick={onCreate}
        >
          <FolderPlus className="size-3.5" />
          创建并加入
        </Button>
      </div>
      {error ? (
        <p className="mt-2 text-sm text-[var(--danger)]" role="alert">
          {error}
        </p>
      ) : null}

      <ConfirmDialog
        open={pendingDelete && Boolean(current)}
        title="删除这个合集？"
        message={
          current
            ? `删除「${current.name}」后，里面的笔记都会留下来，只是不再属于这个合集。`
            : ""
        }
        confirmLabel="删除合集"
        danger
        onConfirm={() => {
          if (current) deleteCollection(current.id);
          setPendingDelete(false);
          setRenaming(false);
        }}
        onCancel={() => setPendingDelete(false)}
      />
    </section>
  );
}
