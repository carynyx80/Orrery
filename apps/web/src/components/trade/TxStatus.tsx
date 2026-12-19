"use client";

import type { TxState } from "@/hooks/trade/useTxFlow";
import { explorerTx } from "@/config/chains";

export function TxStatus({ state, onDismiss }: { state: TxState; onDismiss?: () => void }) {
  if (state.phase === "idle") return null;
  const text =
    state.phase === "approving"
      ? state.label ?? "Approving…"
      : state.phase === "signing"
        ? `Confirm in wallet: ${state.label ?? "transaction"}`
        : state.phase === "confirming"
          ? "Waiting for confirmation on Robinhood Chain…"
          : state.phase === "success"
            ? `${state.label ?? "Transaction"} confirmed`
            : state.error ?? "Transaction failed";
  const tone = state.phase === "error" ? "border-negative/40 text-negative" : state.phase === "success" ? "border-positive/40 text-positive" : "border-border text-muted";
  return (
    <div role={state.phase === "error" ? "alert" : "status"} aria-live="polite" className={`mt-3 flex items-start justify-between gap-3 rounded-md border px-3 py-2 text-sm ${tone}`}>
      <div className="min-w-0 break-words">
        {text}
        {state.hash && (
          <a href={explorerTx(state.hash)} target="_blank" rel="noreferrer" className="ml-2 underline underline-offset-2">
            View on Blockscout
          </a>
        )}
      </div>
      {onDismiss && (state.phase === "success" || state.phase === "error") && (
        <button type="button" onClick={onDismiss} className="shrink-0 text-xs text-muted hover:text-fg" aria-label="Dismiss status">
          Dismiss
        </button>
      )}
    </div>
  );
}
