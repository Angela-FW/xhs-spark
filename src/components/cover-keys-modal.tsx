"use client";

import { createPortal } from "react-dom";
import { CoverKeysForm } from "@/components/cover-keys-form";
import { Button } from "@/components/ui/button";
import { hasUsableCoverKeys, type StoredCoverKeys } from "@/lib/cover-keys";

type Props = {
  open: boolean;
  onClose: () => void;
  /** Called after user saves a usable key set */
  onConfigured?: (keys: StoredCoverKeys) => void;
};

export function CoverKeysModal({ open, onClose, onConfigured }: Props) {
  if (!open) return null;
  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      className="paper-overlay fixed inset-0 z-[100] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cover-keys-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="paper-sheet max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3
              id="cover-keys-title"
              className="font-display text-[1.35rem] leading-tight text-[var(--ink)]"
            >
              <span className="ink-underline">配置生图 Key</span>
            </h3>
            <p className="mt-2 text-xs leading-5 text-[var(--ink-soft)]">
              用硅基流动 Kolors。每人一把 Key，登录后只同步到你的账号，不占用别人额度。
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-10 shrink-0 rounded-full border-[var(--ink)]/20 bg-white/70 px-4"
            onClick={onClose}
          >
            关闭
          </Button>
        </div>

        <div className="mt-4">
          <CoverKeysForm
            onSaved={(keys) => {
              if (hasUsableCoverKeys(keys)) {
                onConfigured?.(keys);
                onClose();
              }
            }}
          />
        </div>
      </div>
    </div>,
    document.body,
  );
}
