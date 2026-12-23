"use client";

import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";

type Props = {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = "确定继续",
  cancelLabel = "取消",
  danger,
  onConfirm,
  onCancel,
}: Props) {
  if (!open) return null;
  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      className="paper-overlay fixed inset-0 z-[100] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="paper-sheet w-full max-w-md rounded-2xl p-5">
        <h3
          id="confirm-dialog-title"
          className="font-display text-[1.35rem] leading-tight text-[var(--ink)]"
        >
          <span className="ink-underline">{title}</span>
        </h3>
        <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-[var(--ink-soft)]">
          {message}
        </p>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-10 rounded-full border-[var(--ink)]/20 bg-white/70 px-4"
            onClick={onCancel}
          >
            {cancelLabel}
          </Button>
          <Button
            type="button"
            size="sm"
            className="h-10 rounded-full bg-[var(--coral)] px-4 text-white hover:bg-[var(--coral-deep)]"
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
