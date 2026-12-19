"use client";

import { useMemo, useState } from "react";
import { TOKENS, type RbhToken } from "@orrery/shared";
import { Badge, cx } from "@/components/ui";
import { lookupToken } from "@/lib/rbh/tokens";
import { orreryAddress } from "@/lib/contracts";
import { shortAddress } from "@/lib/format/address";
import { Modal } from "./Modal";

/** Verified tokens plus $ORRY once OrreryToken is deployed. */
export function useSelectableTokens(): RbhToken[] {
  return useMemo(() => {
    const orry = orreryAddress("OrreryToken");
    const list: RbhToken[] = [...TOKENS];
    if (orry) list.push({ symbol: "ORRY", name: "Orrery", address: orry, decimals: 18, isStock: false, creditCollateral: false });
    return list;
  }, []);
}

export function TokenBadges({ token }: { token: RbhToken }) {
  return (
    <span className="flex flex-wrap gap-1">
      {token.isStock && <Badge tone="accent">Stock</Badge>}
      {token.lowLiquidity && <Badge tone="warning">Low liquidity</Badge>}
    </span>
  );
}

export function TokenSelect({
  value,
  onChange,
  label,
  exclude,
  filter,
}: {
  value: RbhToken | undefined;
  onChange: (t: RbhToken) => void;
  label: string;
  exclude?: string;
  filter?: (t: RbhToken) => boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const all = useSelectableTokens();
  const lookup = query.trim().startsWith("0x") ? lookupToken(query) : null;
  const list = all.filter(
    (t) =>
      (!filter || filter(t)) &&
      t.address.toLowerCase() !== exclude?.toLowerCase() &&
      (!query || lookup || t.symbol.toLowerCase().includes(query.toLowerCase()) || t.name.toLowerCase().includes(query.toLowerCase())),
  );
  const shown = lookup?.kind === "verified" ? list.filter((t) => t.address.toLowerCase() === lookup.token.address.toLowerCase()) : lookup ? [] : list;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`${label}: ${value?.symbol ?? "select token"}`}
        className="flex min-h-[44px] shrink-0 items-center gap-2 rounded-md border border-border bg-surface-2 px-3 text-sm font-semibold hover:border-accent"
      >
        <TokenGlyph symbol={value?.symbol} />
        {value?.symbol ?? "Select"}
        <span aria-hidden className="text-muted">▾</span>
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={label}>
        <label className="sr-only" htmlFor="token-search">
          Search symbol or paste address
        </label>
        <input
          id="token-search"
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search symbol or paste 0x address"
          className="font-mono-num mb-3 min-h-[44px] w-full rounded-md border border-border bg-bg px-3 text-sm outline-none focus:border-accent"
        />
        {lookup?.kind === "denied" && (
          <div role="alert" className="mb-3 rounded-md border border-negative bg-negative/10 p-3 text-sm text-negative">
            <div className="font-semibold">Blocked: hard-denied address</div>
            <div className="font-mono-num mt-1 break-all text-xs">{lookup.address}</div>
            <div className="mt-1">{lookup.reason} Orrery rejects this token at the contract, indexer and interface layers; governance can never allow-list it.</div>
          </div>
        )}
        {lookup?.kind === "unknown" && (
          <div role="alert" className="mb-3 rounded-md border border-warning/60 bg-warning/10 p-3 text-sm text-warning">
            <div className="font-semibold">Rejected: not a verified Robinhood Chain token</div>
            <div className="font-mono-num mt-1 break-all text-xs">{lookup.address}</div>
            <div className="mt-1">Only tokens verified on chain 4663 can be traded through Orrery.</div>
          </div>
        )}
        <ul role="listbox" aria-label="Verified tokens" className="max-h-[50vh] space-y-1 overflow-y-auto">
          {shown.map((t) => (
            <li key={t.address}>
              <button
                type="button"
                role="option"
                aria-selected={value?.address === t.address}
                onClick={() => {
                  onChange(t);
                  setOpen(false);
                  setQuery("");
                }}
                className={cx("flex w-full items-center gap-3 rounded-md px-3 py-2 text-left hover:bg-surface-2", value?.address === t.address && "bg-surface-2")}
              >
                <TokenGlyph symbol={t.symbol} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2 text-sm font-semibold">
                    {t.symbol} <TokenBadges token={t} />
                  </span>
                  <span className="block truncate text-xs text-muted">{t.name}</span>
                </span>
                <span className="font-mono-num text-xs text-muted">{shortAddress(t.address)}</span>
              </button>
            </li>
          ))}
          {shown.length === 0 && !lookup && <li className="px-3 py-6 text-center text-sm text-muted">No verified token matches “{query}”.</li>}
        </ul>
      </Modal>
    </>
  );
}

export function TokenGlyph({ symbol }: { symbol?: string }) {
  return (
    <span aria-hidden className="font-mono-num inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-border bg-bg text-[10px] text-accent">
      {(symbol ?? "?").slice(0, 2).toUpperCase()}
    </span>
  );
}
