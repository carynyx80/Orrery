"use client";

import { useBlockNumber } from "wagmi";
import { IconMoon, IconMute, IconSound, IconSun } from "@/components/icons";
import { cx } from "@/components/ui";
import { activeChain } from "@/config/chains";
import { useOrreryAudio } from "@/hooks/useOrreryAudio";
import { useTheme } from "@/hooks/useTheme";

const iconBtn =
  "inline-flex h-11 w-11 items-center justify-center rounded-md border border-transparent text-muted transition hover:border-border hover:bg-surface-2 hover:text-fg";

export function ThemeToggle({ className }: { className?: string }) {
  const { theme, toggle } = useTheme();
  const next = theme === "dark" ? "light" : "dark";
  return (
    <button type="button" onClick={toggle} className={cx(iconBtn, className)} aria-label={`Switch to ${next} theme`} title={`Switch to ${next} theme`}>
      {theme === "dark" ? <IconSun size={18} /> : <IconMoon size={18} />}
    </button>
  );
}

export function AudioToggle({ className }: { className?: string }) {
  const { muted, toggleMuted } = useOrreryAudio();
  return (
    <button
      type="button"
      onClick={toggleMuted}
      className={cx(iconBtn, className)}
      aria-pressed={!muted}
      aria-label={muted ? "Unmute interface sounds" : "Mute interface sounds"}
      title={muted ? "Unmute interface sounds" : "Mute interface sounds"}
    >
      {muted ? <IconMute size={18} /> : <IconSound size={18} />}
    </button>
  );
}

/** Live Robinhood Chain block number with an RPC health pulse (green = live, amber = degraded/unreachable). */
export function BlockHeartbeat({ compact = false }: { compact?: boolean }) {
  const { data, isError, isPending, dataUpdatedAt } = useBlockNumber({ chainId: activeChain.id, watch: true });
  const stale = dataUpdatedAt > 0 && Date.now() - dataUpdatedAt > 30_000;
  const healthy = !isError && !isPending && !stale && data !== undefined;
  const label = isError ? "RPC unreachable" : isPending ? "Connecting to RPC" : stale ? "RPC degraded" : "RPC live";
  return (
    <div className="flex items-center gap-2" role="status" aria-live="polite" aria-label={`${activeChain.name} ${label}${data !== undefined ? `, block ${data.toString()}` : ""}`}>
      <span className="relative flex h-2.5 w-2.5" aria-hidden>
        {healthy && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-positive opacity-60" />}
        <span className={cx("relative inline-flex h-2.5 w-2.5 rounded-full", healthy ? "bg-positive" : "bg-warning")} />
      </span>
      {!compact && <span className="hidden text-xs text-muted xl:inline">{activeChain.name}</span>}
      <span className="font-mono-num text-xs text-fg">
        {data !== undefined ? `#${data.toLocaleString("en-US")}` : isError ? "offline" : "…"}
      </span>
    </div>
  );
}
