"use client";

import { useMemo, useState } from "react";
import { useAccount, useReadContract, useReadContracts } from "wagmi";
import { TOKENS, USDG, PARAMS, tokenByAddress, type RbhToken } from "@orrery/shared";
import { Button, Card, EmptyState, ErrorState, NetworkGate, NotDeployed, Skeleton, cx } from "@/components/ui";
import { Modal } from "@/components/trade/Modal";
import { Segmented } from "@/components/trade/Tabs";
import { AmountField, Row } from "@/components/trade/fields";
import { TokenSelect } from "@/components/trade/TokenSelect";
import { TxStatus } from "@/components/trade/TxStatus";
import { useTxFlow } from "@/hooks/trade/useTxFlow";
import { orreryFixedCreditAbi } from "@orrery/shared";
import { orreryAddress } from "@/lib/contracts";
import { activeChain } from "@/config/chains";
import { fixedInterest } from "@/lib/rbh/math";
import { formatBps, formatUnitsFixed, parseUnitsSafe } from "@/lib/format/wad";
import { formatDuration } from "@/lib/format/time";
import { shortAddress } from "@/lib/format/address";
import type { Addr } from "@/lib/rbh/tokens";

const MAX_ROWS = 100;
/** OrreryFixedCredit.OrderStatus / LoanStatus enums. */
const ORDER_OPEN = 1;
const LOAN_ACTIVE = 1;

/** FixedOffer / FixedRequest terms tuple: (principalUsdg, aprBps, durationSeconds, collateralToken, collateralAmountRaw, expiry). */
interface Terms {
  principalUsdg: bigint;
  aprBps: number;
  durationSeconds: number;
  collateralToken: Addr;
  collateralAmountRaw: bigint;
  expiry: bigint;
}
/** A lender offer (maker escrowed USDG) or a borrower request (maker escrowed collateral). */
interface Order {
  kind: "offer" | "request";
  id: bigint;
  maker: Addr;
  status: number;
  terms: Terms;
}
interface Loan {
  loanId: bigint;
  lender: Addr;
  borrower: Addr;
  collateralToken: Addr;
  collateralAmountRaw: bigint;
  principalUsdg: bigint;
  interestUsdg: bigint;
  aprBps: number;
  durationSeconds: number;
  maturity: bigint;
  status: number;
}

/** Most recent ids, newest first. OrreryFixedCredit ids are 1-indexed (1..count). */
function idRange(count: bigint | undefined): bigint[] {
  if (!count || count === 0n) return [];
  const floor = count > BigInt(MAX_ROWS) ? count - BigInt(MAX_ROWS) + 1n : 1n;
  const out: bigint[] = [];
  for (let i = count; i >= floor; i--) out.push(i);
  return out;
}

export function FixedP2P() {
  const fc = orreryAddress("OrreryFixedCredit");
  if (!fc) {
    return (
      <Card title="Fixed-rate P2P credit">
        <p className="mb-4 text-sm text-muted">
          Oracle-independent fixed-term USDG loans: APR {formatBps(PARAMS.fixedCredit.aprBpsMin, 0)}–{formatBps(PARAMS.fixedCredit.aprBpsMax, 0)}, terms {PARAMS.fixedCredit.durationMin / 86400}–{PARAMS.fixedCredit.durationMax / 86400} days, 24h grace before lenders can claim collateral. 10% of interest funds the $ORRY burn.
        </p>
        <NotDeployed contract="OrreryFixedCredit" />
      </Card>
    );
  }
  return <FixedP2PLive fc={fc} />;
}

function FixedP2PLive({ fc }: { fc: Addr }) {
  const { address } = useAccount();
  const tx = useTxFlow();
  const [filter, setFilter] = useState<"all" | "lend" | "borrow">("all");
  const [collFilter, setCollFilter] = useState("all");
  const [createOpen, setCreateOpen] = useState(false);
  const base = { address: fc, abi: orreryFixedCreditAbi, chainId: activeChain.id } as const;
  const offerCount = useReadContract({ ...base, functionName: "offerCount", query: { refetchInterval: 20_000 } });
  const requestCount = useReadContract({ ...base, functionName: "requestCount", query: { refetchInterval: 20_000 } });
  const offerIds = idRange(offerCount.data);
  const requestIds = idRange(requestCount.data);
  const offersQ = useReadContracts({ allowFailure: false, contracts: offerIds.map((id) => ({ ...base, functionName: "getOffer" as const, args: [id] as const })), query: { enabled: offerIds.length > 0 } });
  const requestsQ = useReadContracts({ allowFailure: false, contracts: requestIds.map((id) => ({ ...base, functionName: "getRequest" as const, args: [id] as const })), query: { enabled: requestIds.length > 0 } });
  const mine = useReadContract({ ...base, functionName: "idsOf", args: address ? [address] : undefined, query: { enabled: !!address, refetchInterval: 20_000 } });
  const myLoanIds = mine.data?.[2] ?? [];
  const loansQ = useReadContracts({ allowFailure: false, contracts: myLoanIds.map((id) => ({ ...base, functionName: "getLoan" as const, args: [id] as const })), query: { enabled: myLoanIds.length > 0 } });
  const credited = useReadContract({ ...base, functionName: "creditedUsdg", args: address ? [address] : undefined, query: { enabled: !!address, refetchInterval: 30_000 } });
  const now = BigInt(Math.floor(Date.now() / 1000));

  const orders = useMemo<Order[]>(() => {
    const o: Order[] = (offersQ.data ?? []).map((x, i) => ({ kind: "offer", id: offerIds[i]!, maker: x.lender, status: x.status, terms: x.terms }));
    const r: Order[] = (requestsQ.data ?? []).map((x, i) => ({ kind: "request", id: requestIds[i]!, maker: x.borrower, status: x.status, terms: x.terms }));
    return [...o, ...r];
    // ids derive from the counts; the multicall query key includes the ids, so data always matches them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offersQ.data, requestsQ.data, offerCount.data, requestCount.data]);
  // Accept reverts with OrderExpired once block.timestamp > expiry.
  const open = orders.filter((o) => o.status === ORDER_OPEN && o.terms.expiry >= now);
  const shown = open.filter((o) => (filter === "all" || (filter === "lend") === (o.kind === "offer")) && (collFilter === "all" || o.terms.collateralToken.toLowerCase() === collFilter));
  const myOpen = address ? open.filter((o) => o.maker.toLowerCase() === address.toLowerCase()) : [];
  const myLoans: Loan[] = (loansQ.data ?? []).map((l, i) => ({ ...l, loanId: myLoanIds[i]! })).filter((l) => l.status === LOAN_ACTIVE);

  function refetchAll() {
    void offerCount.refetch();
    void requestCount.refetch();
    void offersQ.refetch();
    void requestsQ.refetch();
    void mine.refetch();
    void loansQ.refetch();
    void credited.refetch();
  }

  function accept(o: Order) {
    if (o.kind === "offer") {
      // Accepting a lender offer = you borrow: OrreryFixedCredit pulls your collateral and sends you the escrowed USDG.
      void tx
        .run({ address: fc, abi: orreryFixedCreditAbi, functionName: "acceptOffer", args: [o.id], label: `Borrow against offer #${o.id}` }, [{ token: o.terms.collateralToken, spender: fc, amount: o.terms.collateralAmountRaw }])
        .then((ok) => ok && refetchAll());
    } else {
      // Accepting a borrower request = you lend: OrreryFixedCredit pulls the USDG principal from you to the borrower.
      void tx
        .run({ address: fc, abi: orreryFixedCreditAbi, functionName: "acceptRequest", args: [o.id], label: `Fund request #${o.id}` }, [{ token: USDG.address, spender: fc, amount: o.terms.principalUsdg }])
        .then((ok) => ok && refetchAll());
    }
  }

  function cancel(o: Order) {
    const call =
      o.kind === "offer"
        ? tx.run({ address: fc, abi: orreryFixedCreditAbi, functionName: "cancelLenderOffer", args: [o.id], label: `Cancel offer #${o.id}` })
        : tx.run({ address: fc, abi: orreryFixedCreditAbi, functionName: "cancelBorrowerRequest", args: [o.id], label: `Cancel request #${o.id}` });
    void call.then((ok) => ok && refetchAll());
  }

  const loading = offerCount.isLoading || requestCount.isLoading || offersQ.isLoading || requestsQ.isLoading;
  const loadError = offerCount.isError || requestCount.isError || offersQ.isError || requestsQ.isError;
  return (
    <div className="space-y-5">
      <Card
        title="Lender offers & borrower requests"
        action={
          <Button onClick={() => setCreateOpen(true)} disabled={!address}>
            Create offer
          </Button>
        }
      >
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <div className="w-full max-w-80">
            <Segmented label="Offer type" size="sm" value={filter} onChange={setFilter} options={[{ id: "all", label: "All" }, { id: "lend", label: "Lender offers" }, { id: "borrow", label: "Borrower requests" }]} />
          </div>
          <label className="sr-only" htmlFor="coll-filter">
            Collateral filter
          </label>
          <select id="coll-filter" value={collFilter} onChange={(e) => setCollFilter(e.target.value)} className="min-h-[38px] rounded-md border border-border bg-bg px-2 text-sm">
            <option value="all">All collateral</option>
            {TOKENS.filter((t) => t.creditCollateral).map((t) => (
              <option key={t.address} value={t.address.toLowerCase()}>
                {t.symbol}
              </option>
            ))}
          </select>
        </div>
        <NetworkGate>
          {loadError ? (
            <ErrorState message="Could not read OrreryFixedCredit offers." onRetry={refetchAll} />
          ) : loading ? (
            <Skeleton className="h-32 w-full" />
          ) : shown.length === 0 ? (
            <EmptyState title="No open fixed-rate offers" body="Be the first: create a lender offer or a borrower request." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm">
                <thead className="text-left text-[11px] uppercase tracking-wider text-muted">
                  <tr>
                    {["#", "Type", "Principal", "APR", "Term", "Collateral", "Expires", ""].map((h) => (
                      <th key={h} className="py-2 font-medium">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {shown.map((o) => {
                    const ct = tokenByAddress(o.terms.collateralToken);
                    const isMine = !!address && o.maker.toLowerCase() === address.toLowerCase();
                    return (
                      <tr key={`${o.kind}-${o.id}`} className="border-t border-border">
                        <td className="font-mono-num py-2">{o.id.toString()}</td>
                        <td className={o.kind === "offer" ? "text-positive" : "text-accent-2"}>{o.kind === "offer" ? "Lender offer" : "Borrower request"}</td>
                        <td className="font-mono-num">{formatUnitsFixed(o.terms.principalUsdg, 6, 2)} USDG</td>
                        <td className="font-mono-num">{formatBps(o.terms.aprBps)}</td>
                        <td className="font-mono-num">{Math.round(o.terms.durationSeconds / 86400)}d</td>
                        <td className="font-mono-num">{ct ? `${formatUnitsFixed(o.terms.collateralAmountRaw, ct.decimals, 4)} ${ct.symbol}` : shortAddress(o.terms.collateralToken)}</td>
                        <td className="font-mono-num text-muted">{formatDuration(Number(o.terms.expiry - now))}</td>
                        <td className="text-right">
                          <Button variant="secondary" className="min-h-[32px] px-3 text-xs" disabled={!address || isMine || tx.busy} onClick={() => accept(o)}>
                            {isMine ? "Yours" : o.kind === "offer" ? "Borrow" : "Lend"}
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </NetworkGate>
        <TxStatus state={tx.state} onDismiss={tx.reset} />
      </Card>

      {address && (myOpen.length > 0 || (credited.data ?? 0n) > 0n) && (
        <Card title="Your open offers & requests">
          <div className="space-y-2">
            {(credited.data ?? 0n) > 0n && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-positive/40 bg-positive/5 p-3 text-sm">
                <span>
                  {formatUnitsFixed(credited.data ?? 0n, 6, 2)} USDG of loan repayments is credited to you (the direct transfer to your address failed).
                </span>
                <Button disabled={tx.busy} onClick={() => void tx.run({ address: fc, abi: orreryFixedCreditAbi, functionName: "withdrawCredited", args: [address], label: "Withdraw credited USDG" }).then((ok) => ok && refetchAll())}>
                  Withdraw
                </Button>
              </div>
            )}
            {myOpen.map((o) => {
              const ct = tokenByAddress(o.terms.collateralToken);
              return (
                <div key={`mine-${o.kind}-${o.id}`} className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-bg p-3 text-sm">
                  <span>
                    {o.kind === "offer" ? "Lender offer" : "Borrower request"} #{o.id.toString()} · {formatUnitsFixed(o.terms.principalUsdg, 6, 2)} USDG @ {formatBps(o.terms.aprBps)} ·{" "}
                    {ct ? `${formatUnitsFixed(o.terms.collateralAmountRaw, ct.decimals, 4)} ${ct.symbol}` : shortAddress(o.terms.collateralToken)}
                  </span>
                  <Button variant="secondary" disabled={tx.busy} onClick={() => cancel(o)}>
                    Cancel & refund {o.kind === "offer" ? "USDG" : (ct?.symbol ?? "collateral")}
                  </Button>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      <Card title="Your active fixed-rate loans">
        {!address ? (
          <EmptyState title="Connect a wallet to see your loans" />
        ) : mine.isLoading || loansQ.isLoading ? (
          <Skeleton className="h-20 w-full" />
        ) : myLoans.length === 0 ? (
          <EmptyState title="No active fixed-rate loans" />
        ) : (
          <div className="space-y-2">
            {myLoans.map((l) => {
              const isBorrower = l.borrower.toLowerCase() === address.toLowerCase();
              const owed = l.principalUsdg + l.interestUsdg;
              const left = Number(l.maturity - now);
              const claimable = !isBorrower && now > l.maturity + BigInt(PARAMS.fixedCredit.graceSeconds);
              const ct = tokenByAddress(l.collateralToken);
              return (
                <div key={l.loanId.toString()} className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-bg p-3">
                  <div className="text-sm">
                    <div className="font-semibold">
                      Loan #{l.loanId.toString()} · {isBorrower ? "Borrowing" : "Lending"} {formatUnitsFixed(l.principalUsdg, 6, 2)} USDG @ {formatBps(l.aprBps)}
                    </div>
                    <div className="font-mono-num text-xs text-muted">
                      Collateral {ct ? `${formatUnitsFixed(l.collateralAmountRaw, ct.decimals, 4)} ${ct.symbol}` : shortAddress(l.collateralToken)} · Interest {formatUnitsFixed(l.interestUsdg, 6, 2)} USDG ·{" "}
                      <span className={cx(left < 86400 && "text-warning", left < 0 && "text-negative")}>{left > 0 ? `matures in ${formatDuration(left)}` : `matured ${formatDuration(-left)} ago`}</span>
                    </div>
                  </div>
                  {isBorrower ? (
                    <Button disabled={tx.busy} onClick={() => void tx.run({ address: fc, abi: orreryFixedCreditAbi, functionName: "repayFixedLoan", args: [l.loanId], label: `Repay loan #${l.loanId}` }, [{ token: USDG.address, spender: fc, amount: owed }]).then((ok) => ok && refetchAll())}>
                      Repay {formatUnitsFixed(owed, 6, 2)} USDG
                    </Button>
                  ) : (
                    <Button variant="secondary" disabled={!claimable || tx.busy} onClick={() => void tx.run({ address: fc, abi: orreryFixedCreditAbi, functionName: "claimDefaultCollateral", args: [l.loanId], label: "Claim default collateral" }).then((ok) => ok && refetchAll())}>
                      {claimable ? "Claim collateral" : "Claimable after maturity + 24h"}
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Card>
      <CreateOfferModal fc={fc} open={createOpen} onClose={() => setCreateOpen(false)} onCreated={refetchAll} />
    </div>
  );
}

function CreateOfferModal({ fc, open, onClose, onCreated }: { fc: Addr; open: boolean; onClose: () => void; onCreated: () => void }) {
  const tx = useTxFlow();
  const [side, setSide] = useState<"lend" | "borrow">("lend");
  const [principal, setPrincipal] = useState("");
  const [apr, setApr] = useState("8");
  const [days, setDays] = useState("30");
  const [coll, setColl] = useState<RbhToken>(TOKENS.find((t) => t.symbol === "WETH")!);
  const [collAmt, setCollAmt] = useState("");
  const [expiryDays, setExpiryDays] = useState("7");
  const p = parseUnitsSafe(principal || "0", 6) ?? 0n;
  const aprBps = Math.round(Number(apr || "0") * 100);
  const dur = Math.round(Number(days || "0")) * 86400;
  const c = parseUnitsSafe(collAmt || "0", coll.decimals) ?? 0n;
  const interest = p > 0n && dur > 0 ? fixedInterest(p, aprBps, dur) : 0n;
  let error: string | null = null;
  if (p === 0n) error = "Enter principal";
  else if (aprBps < PARAMS.fixedCredit.aprBpsMin || aprBps > PARAMS.fixedCredit.aprBpsMax) error = `APR must be ${formatBps(PARAMS.fixedCredit.aprBpsMin, 0)}–${formatBps(PARAMS.fixedCredit.aprBpsMax, 0)}`;
  else if (dur < PARAMS.fixedCredit.durationMin || dur > PARAMS.fixedCredit.durationMax) error = "Term must be 7–365 days";
  else if (c === 0n) error = "Enter collateral amount";

  async function submit() {
    const offer = { principalUsdg: p, aprBps, durationSeconds: dur, collateralToken: coll.address, collateralAmountRaw: c, expiry: BigInt(Math.floor(Date.now() / 1000) + Math.round(Number(expiryDays || "1")) * 86400) };
    const ok =
      side === "lend"
        ? await tx.run({ address: fc, abi: orreryFixedCreditAbi, functionName: "createLenderOffer", args: [offer], label: "Create lender offer" }, [{ token: USDG.address, spender: fc, amount: p }])
        : await tx.run({ address: fc, abi: orreryFixedCreditAbi, functionName: "createBorrowerRequest", args: [offer], label: "Create borrower request" }, [{ token: coll.address, spender: fc, amount: c }]);
    if (ok) onCreated();
  }

  return (
    <Modal open={open} onClose={onClose} title="Create fixed-rate offer">
      <div className="space-y-3">
        <Segmented label="Offer side" value={side} onChange={setSide} options={[{ id: "lend", label: "I lend USDG" }, { id: "borrow", label: "I borrow USDG" }]} />
        <AmountField label="Principal" value={principal} onChange={setPrincipal} suffix="USDG" />
        <div className="grid grid-cols-3 gap-2">
          <AmountField label="APR %" value={apr} onChange={setApr} />
          <AmountField label="Term (days)" value={days} onChange={setDays} />
          <AmountField label="Offer expires (days)" value={expiryDays} onChange={setExpiryDays} />
        </div>
        <div className="flex items-end gap-2">
          <TokenSelect label="Collateral token" value={coll} onChange={setColl} filter={(t) => t.creditCollateral} />
          <div className="flex-1">
            <AmountField label="Collateral required" value={collAmt} onChange={setCollAmt} />
          </div>
        </div>
        <div className="rounded-md border border-border bg-bg px-3 py-2">
          <Row label="Interest at maturity" value={`${formatUnitsFixed(interest, 6, 2)} USDG`} />
          <Row label="Lender receives (90%)" value={`${formatUnitsFixed(p + interest - interest / 10n, 6, 2)} USDG`} />
          <Row label="$ORRY burn (10% of interest)" value={`${formatUnitsFixed(interest / 10n, 6, 2)} USDG`} />
          <Row label="You escrow now" value={side === "lend" ? `${principal || "0"} USDG` : `${collAmt || "0"} ${coll.symbol}`} />
        </div>
        <Button className="w-full" disabled={!!error || tx.busy} onClick={() => void submit()}>
          {tx.busy ? "Working…" : error ?? (side === "lend" ? "Escrow USDG & post offer" : "Escrow collateral & post request")}
        </Button>
        <TxStatus state={tx.state} onDismiss={tx.reset} />
      </div>
    </Modal>
  );
}
