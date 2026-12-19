"use client";

import type { ReactNode } from "react";
import { useId } from "react";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import { cx } from "@/components/ui";

export function AmountField({
  label,
  value,
  onChange,
  suffix,
  hint,
  onMax,
  invalid,
  disabled,
  placeholder = "0.00",
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  suffix?: ReactNode;
  hint?: ReactNode;
  onMax?: () => void;
  invalid?: boolean;
  disabled?: boolean;
  placeholder?: string;
}) {
  const id = useId();
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-xs font-medium uppercase tracking-wider text-muted">
          {label}
        </label>
        {hint && <div className="font-mono-num text-xs text-muted">{hint}</div>}
      </div>
      <div className={cx("flex items-center gap-2 rounded-md border bg-bg px-3 focus-within:border-accent focus-within:shadow-[0_0_0_3px_var(--orrery-ring)]", invalid ? "border-negative/60" : "border-border")}>
        <input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          value={value}
          disabled={disabled}
          placeholder={placeholder}
          aria-invalid={invalid || undefined}
          onChange={(e) => {
            const v = e.target.value.replace(",", ".");
            if (/^\d*\.?\d*$/.test(v)) onChange(v);
          }}
          className="font-mono-num min-h-[44px] w-full min-w-0 bg-transparent focus-visible:shadow-none focus-visible:outline-none text-lg text-fg outline-none placeholder:text-muted/50 disabled:opacity-60"
        />
        {onMax && (
          <button type="button" onClick={onMax} className="rounded px-2 py-1 text-xs font-semibold text-accent hover:bg-surface-2">
            MAX
          </button>
        )}
        {suffix && <div className="shrink-0 text-sm text-muted">{suffix}</div>}
      </div>
    </div>
  );
}

export function Row({ label, value, tone }: { label: ReactNode; value: ReactNode; tone?: "positive" | "negative" | "warning" | "muted" }) {
  const t = tone === "positive" ? "text-positive" : tone === "negative" ? "text-negative" : tone === "warning" ? "text-warning" : tone === "muted" ? "text-muted" : "text-fg";
  return (
    <div className="flex items-center justify-between gap-3 py-1 text-sm">
      <span className="text-muted">{label}</span>
      <span className={cx("font-mono-num text-right", t)}>{value}</span>
    </div>
  );
}

export function ConnectPrompt({ body }: { body: string }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-md border border-dashed border-border px-6 py-8 text-center">
      <p className="max-w-sm text-sm text-muted">{body}</p>
      <ConnectButton showBalance={false} chainStatus="none" accountStatus="address" />
    </div>
  );
}

export function PageHeader({ eyebrow, title, children }: { eyebrow: string; title: string; children?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <div className="text-xs font-semibold uppercase tracking-[0.2em] text-accent">{eyebrow}</div>
        <h1 className="mt-1 font-display text-4xl leading-none text-fg md:text-5xl">{title}</h1>
      </div>
      {children}
    </header>
  );
}

/** null or type(uint256).max (contracts return max when there is no debt) render as ∞; undefined = unreadable (oracle revert). */
export function HealthValue({ hfWad }: { hfWad: bigint | null | undefined }) {
  if (hfWad === undefined) return <span className="font-mono-num text-muted" title="Oracle read reverted (stale or paused feed)">n/a</span>;
  if (hfWad === null || hfWad === 2n ** 256n - 1n) return <span className="font-mono-num text-positive">∞</span>;
  const hundredths = Number(hfWad / 10n ** 16n);
  const tone = hundredths >= 150 ? "text-positive" : hundredths >= 110 ? "text-warning" : "text-negative";
  return <span className={cx("font-mono-num", tone)}>{(hundredths / 100).toFixed(2)}</span>;
}
