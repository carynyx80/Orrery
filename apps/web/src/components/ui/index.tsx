"use client";

import type { ButtonHTMLAttributes, ReactNode } from "react";
import { useAccount, useSwitchChain } from "wagmi";
import { activeChain } from "@/config/chains";

export function cx(...c: Array<string | false | null | undefined>) {
  return c.filter(Boolean).join(" ");
}

type Variant = "primary" | "secondary" | "ghost" | "danger";

export function Button({ variant = "primary", className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  const styles: Record<Variant, string> = {
    primary: "bg-accent text-accent-fg hover:brightness-110",
    secondary: "bg-surface-2 text-fg border border-border hover:border-accent",
    ghost: "text-muted hover:text-fg hover:bg-surface-2",
    danger: "bg-negative text-white hover:brightness-110",
  };
  return (
    <button
      {...p}
      className={cx(
        "inline-flex min-h-[44px] items-center justify-center gap-2 rounded-md px-4 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-50",
        styles[variant],
        className,
      )}
    />
  );
}

export function Card({ title, action, className, children }: { title?: ReactNode; action?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={cx("rounded-lg border border-border bg-surface p-5", className)}>
      {(title || action) && (
        <header className="mb-4 flex items-center justify-between gap-3">
          {title && <h2 className="text-sm font-semibold uppercase tracking-wider text-muted">{title}</h2>}
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

export function Stat({ label, value, sub }: { label: ReactNode; value: ReactNode; sub?: ReactNode }) {
  return (
    <div>
      <div className="text-xs uppercase tracking-wider text-muted">{label}</div>
      <div className="font-mono-num mt-1 text-xl text-fg">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-muted">{sub}</div>}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cx("animate-pulse rounded bg-surface-2", className ?? "h-5 w-24")} />;
}

export function EmptyState({ title, body, action }: { title: ReactNode; body?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-md border border-dashed border-border px-6 py-10 text-center">
      <div className="font-mono-num text-sm text-fg">{title}</div>
      {body && <div className="max-w-md text-sm text-muted">{body}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: ReactNode; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-3 rounded-md border border-negative/40 bg-negative/5 px-6 py-8 text-center">
      <div className="text-sm text-negative">{message}</div>
      {onRetry && (
        <Button variant="secondary" onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  );
}

/** Renders children only when the wallet is on the active Robinhood Chain; otherwise a 1-click switch. */
export function NetworkGate({ children }: { children: ReactNode }) {
  const { isConnected, chainId } = useAccount();
  const { switchChain, isPending } = useSwitchChain();
  if (isConnected && chainId !== activeChain.id) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-md border border-warning/40 bg-warning/5 px-6 py-8 text-center">
        <div className="text-sm text-warning">
          Wrong network. Orrery runs on {activeChain.name} ({activeChain.id}).
        </div>
        <Button onClick={() => switchChain({ chainId: activeChain.id })} disabled={isPending}>
          Switch to {activeChain.name}
        </Button>
      </div>
    );
  }
  return <>{children}</>;
}

/** Shown wherever a contract read/write needs an Orrery address that has not been deployed yet. */
export function NotDeployed({ contract }: { contract: string }) {
  return (
    <EmptyState
      title={`${contract} is not deployed on this network yet`}
      body="Addresses load automatically from packages/shared/deployments once the Foundry deploy script broadcasts."
    />
  );
}

export function Badge({ tone = "neutral", children }: { tone?: "neutral" | "positive" | "negative" | "warning" | "accent"; children: ReactNode }) {
  const t = {
    neutral: "border-border text-muted",
    positive: "border-positive/40 text-positive",
    negative: "border-negative/40 text-negative",
    warning: "border-warning/40 text-warning",
    accent: "border-accent/40 text-accent",
  }[tone];
  return <span className={cx("inline-flex items-center rounded border px-1.5 py-0.5 text-[11px] font-medium uppercase tracking-wide", t)}>{children}</span>;
}
