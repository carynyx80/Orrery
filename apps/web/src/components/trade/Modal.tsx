"use client";

import { useEffect, useRef, type ReactNode } from "react";

/** Accessible modal built on the native <dialog> element (focus trap + Escape handled by the browser). */
export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      aria-label={title}
      className={`m-auto w-[calc(100%-2rem)] ${wide ? "max-w-3xl" : "max-w-lg"} rounded-lg border border-border bg-surface p-0 text-fg backdrop:bg-black/60`}
    >
      {open && (
        <div className="p-6">
          <header className="mb-5 flex items-start justify-between gap-4">
            <h2 className="font-display text-2xl leading-tight">{title}</h2>
            <button type="button" onClick={onClose} aria-label="Close dialog" className="rounded-md px-2 py-1 text-muted hover:bg-surface-2 hover:text-fg">
              <span aria-hidden>✕</span>
            </button>
          </header>
          {children}
        </div>
      )}
    </dialog>
  );
}
