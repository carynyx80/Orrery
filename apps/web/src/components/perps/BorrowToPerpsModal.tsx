"use client";

import Link from "next/link";
import { useAccount } from "wagmi";
import { USDG } from "@orrery/shared";
import { Modal } from "@/components/trade/Modal";
import { Row } from "@/components/trade/fields";
import { Badge, Button } from "@/components/ui";
import { DepositBorrowForm } from "@/components/credit/DepositBorrowForm";
import { useRbhBalances } from "@/hooks/trade/useRbhReads";
import { useHlUser } from "@/hooks/trade/useHyperliquid";
import { formatUnitsFixed } from "@/lib/format/wad";
import { dec, fmt } from "@/lib/hyperliquid/decimal";

/** Guided Borrow-to-Perps (§8.3): borrow USDG on Robinhood Chain, then fund Hyperliquid margin yourself. */
export function BorrowToPerpsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { address } = useAccount();
  const bal = useRbhBalances(address);
  const hl = useHlUser(open ? address : undefined);
  const usdg = bal.balances?.find((b) => b.token.address === USDG.address)?.raw;
  const equity = dec(hl.data?.clearinghouseState?.marginSummary.accountValue);
  const funded = equity !== null && equity > 0n;

  return (
    <Modal open={open} onClose={onClose} title="Borrow-to-Perps" wide>
      <ol className="grid gap-5 md:grid-cols-2">
        <li className="rounded-md border border-border p-4">
          <h3 className="mb-1 text-sm font-semibold">Step 1 · Deposit collateral & borrow USDG</h3>
          <p className="mb-4 text-xs text-muted">One transaction on Robinhood Chain via OrreryCredit.depositAndBorrow.</p>
          <DepositBorrowForm modes={["depositBorrow"]} onSuccess={() => void bal.refetch()} />
        </li>
        <li className="rounded-md border border-border p-4">
          <h3 className="mb-1 text-sm font-semibold">Step 2 · Deploy margin on Hyperliquid</h3>
          <p className="mb-4 text-xs text-muted">Hyperliquid margin is USDC on Hyperliquid L1. Moving funds there is a separate bridge step you control; nothing teleports automatically.</p>
          <div className="mb-4 rounded-md border border-border bg-bg px-3 py-2">
            <Row label="USDG in wallet (chain 4663)" value={usdg !== undefined ? `${formatUnitsFixed(usdg, USDG.decimals, 2)} USDG` : address ? "…" : "—"} />
            <Row
              label="Hyperliquid account equity"
              value={!address ? "—" : hl.isError ? "Unavailable" : hl.isLoading ? "…" : `$${fmt(equity, 2)}`}
              tone={hl.isError ? "warning" : undefined}
            />
          </div>
          <ul className="space-y-2 text-sm">
            <li className="flex items-center justify-between gap-2">
              <span>1. Borrowed USDG in wallet</span>
              {usdg !== undefined && usdg > 0n ? <Badge tone="positive">Done</Badge> : <Badge>Pending</Badge>}
            </li>
            <li className="flex items-center justify-between gap-2">
              <span>2. Convert / bridge to USDC and deposit to Hyperliquid</span>
              {funded ? <Badge tone="positive">Detected</Badge> : <Badge>Waiting</Badge>}
            </li>
            <li className="flex items-center justify-between gap-2">
              <span>3. Margin visible to the Orrery terminal</span>
              {funded ? <Badge tone="positive">Live</Badge> : <Badge>Waiting</Badge>}
            </li>
          </ul>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link href="/swap" className="inline-flex min-h-[40px] items-center rounded-md border border-border bg-surface-2 px-3 text-sm font-semibold hover:border-accent">
              Swap on Orrery
            </Link>
            <a href="https://app.hyperliquid.xyz/portfolio" target="_blank" rel="noreferrer" className="inline-flex min-h-[40px] items-center rounded-md border border-border bg-surface-2 px-3 text-sm font-semibold hover:border-accent">
              Hyperliquid deposit ↗
            </a>
            {hl.isError && (
              <Button variant="ghost" onClick={hl.refetch}>
                Retry Hyperliquid
              </Button>
            )}
          </div>
          <p className="mt-3 text-xs text-muted">This checklist updates automatically when Hyperliquid reports margin on your account.</p>
        </li>
      </ol>
    </Modal>
  );
}
