"use client";

import { useRef } from "react";
import { cx } from "@/components/ui";

export function Tabs<T extends string>({ tabs, value, onChange, label }: { tabs: ReadonlyArray<{ id: T; label: string }>; value: T; onChange: (v: T) => void; label: string }) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  return (
    <div role="tablist" aria-label={label} className="flex flex-wrap gap-1 rounded-md border border-border bg-surface p-1">
      {tabs.map((t, i) => (
        <button
          key={t.id}
          ref={(el) => {
            refs.current[i] = el;
          }}
          role="tab"
          type="button"
          id={`tab-${t.id}`}
          aria-selected={value === t.id}
          aria-controls={`panel-${t.id}`}
          tabIndex={value === t.id ? 0 : -1}
          onClick={() => onChange(t.id)}
          onKeyDown={(e) => {
            if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
            const n = (i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length;
            const next = tabs[n];
            if (next) {
              onChange(next.id);
              refs.current[n]?.focus();
            }
          }}
          className={cx(
            "min-h-[40px] rounded px-3 text-sm font-medium transition",
            value === t.id ? "bg-surface-2 text-fg shadow-[inset_0_-2px_0_var(--orrery-accent)]" : "text-muted hover:text-fg",
          )}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function Segmented<T extends string>({ options, value, onChange, label, size = "md" }: { options: ReadonlyArray<{ id: T; label: string; tone?: "positive" | "negative" }>; value: T; onChange: (v: T) => void; label: string; size?: "sm" | "md" }) {
  return (
    <div role="radiogroup" aria-label={label} className={cx("grid gap-1 rounded-md border border-border bg-bg p-1", options.length > 4 ? "grid-cols-3" : "auto-cols-fr grid-flow-col")}>
      {options.map((o) => {
        const on = value === o.id;
        const tone = on && o.tone === "positive" ? "bg-positive/15 text-positive" : on && o.tone === "negative" ? "bg-negative/15 text-negative" : on ? "bg-surface-2 text-fg" : "text-muted hover:text-fg";
        return (
          <button key={o.id} type="button" role="radio" aria-checked={on} onClick={() => onChange(o.id)} className={cx("rounded font-medium transition", size === "sm" ? "min-h-[32px] px-2 text-xs" : "min-h-[38px] px-3 text-sm", tone)}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
