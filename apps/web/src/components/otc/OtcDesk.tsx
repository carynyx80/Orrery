"use client";

import { useState } from "react";
import { useAccount } from "wagmi";
import { PARAMS } from "@orrery/shared";
import { Button, Card, EmptyState, ErrorState, NetworkGate, NotDeployed, Skeleton } from "@/components/ui";
import { Tabs } from "@/components/trade/Tabs";
import { PageHeader } from "@/components/trade/fields";
import { useOtcDeals } from "@/hooks/trade/useOtc";
import { orreryAddress } from "@/lib/contracts";
import { DealTable } from "./DealTable";
import { CreateDealWizard } from "./CreateDealWizard";
import { VestingClaims } from "./VestingClaims";
import { dealStatus } from "./otcShared";

type Tab = "public" | "vested" | "mine" | "claims";
const ZERO = "0x0000000000000000000000000000000000000000";

export function OtcDesk() {
  const { address } = useAccount();
  const [tab, setTab] = useState<Tab>("public");
  const [wizard, setWizard] = useState(false);
  const deals = useOtcDeals();
  const now = BigInt(Math.floor(Date.now() / 1000));
  const all = deals.data ?? [];
  const open = all.filter((d) => dealStatus(d, now) === "open" && d.allowedTaker.toLowerCase() === ZERO);
  const lists: Record<Exclude<Tab, "claims">, typeof all> = {
    public: open.filter((d) => d.cliffDuration === 0n && d.vestingDuration === 0n),
    vested: open.filter((d) => d.cliffDuration > 0n || d.vestingDuration > 0n),
    mine: address ? all.filter((d) => d.maker.toLowerCase() === address.toLowerCase()) : [],
  };

  let body: React.ReactNode;
  if (tab === "claims") body = <VestingClaims />;
  else if (deals.source === "none") body = <NotDeployed contract="OrreryOTC" />;
  else if (deals.isLoading) body = <div className="space-y-2">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}</div>;
  else if (deals.isError) body = <ErrorState message={`Could not load OTC deals from ${deals.source === "api" ? "the Orrery API" : "OrreryOTC"}.`} onRetry={() => void deals.refetch()} />;
  else if (tab === "mine" && !address) body = <EmptyState title="Connect a wallet to see deals you created" />;
  else if (lists[tab].length === 0)
    body = (
      <EmptyState
        title={tab === "public" ? "No open public deals" : tab === "vested" ? "No open cliff / vested deals" : "You have not created any deals"}
        body="Fixed-price, zero-slippage escrow with partial fills. Create the first block."
        action={<Button onClick={() => setWizard(true)}>Create deal</Button>}
      />
    );
  else body = <DealTable deals={lists[tab]} showStatus={tab === "mine"} />;

  return (
    <div>
      <PageHeader eyebrow="Pro OTC block desk" title="OTC Desk">
        <Button onClick={() => setWizard(true)} disabled={!orreryAddress("OrreryOTC")} title={orreryAddress("OrreryOTC") ? undefined : "OrreryOTC is not deployed yet"}>
          Create deal
        </Button>
      </PageHeader>
      <div className="mb-4">
        <Tabs
          label="OTC views"
          value={tab}
          onChange={setTab}
          tabs={[
            { id: "public", label: "Public Order Board" },
            { id: "vested", label: "Vested / Cliff Deals" },
            { id: "mine", label: "My Deals" },
            { id: "claims", label: "My Vesting Claims" },
          ]}
        />
      </div>
      <Card>
        <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
          <NetworkGate>{body}</NetworkGate>
        </div>
      </Card>
      <p className="mt-3 text-xs text-muted">
        Takers pay the maker&apos;s fixed price; a {(PARAMS.otcFeeBps / 100).toFixed(2)}% protocol fee on proceeds is routed to the $ORRY buyback-and-burn. Makers can cancel unfilled size at any time; vested claims are never paused.
      </p>
      <CreateDealWizard open={wizard} onClose={() => setWizard(false)} onCreated={() => void deals.refetch()} />
    </div>
  );
}
