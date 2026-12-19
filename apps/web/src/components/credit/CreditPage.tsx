"use client";

import { useState } from "react";
import Link from "next/link";
import { useAccount } from "wagmi";
import { Button, Card, Stat } from "@/components/ui";
import { Tabs } from "@/components/trade/Tabs";
import { HealthValue, PageHeader } from "@/components/trade/fields";
import { BorrowToPerpsModal } from "@/components/perps/BorrowToPerpsModal";
import { useCreditPosition } from "@/hooks/trade/useCredit";
import { formatFixed, formatUnitsFixed } from "@/lib/format/wad";
import { StockStatusTable } from "./StockStatusTable";
import { HealthSimulator } from "./HealthSimulator";
import { DepositBorrowForm } from "./DepositBorrowForm";
import { LpCollateral } from "./LpCollateral";
import { FixedP2P } from "./FixedP2P";

type Tab = "cross" | "lp" | "fixed";

export function CreditPage() {
  const [tab, setTab] = useState<Tab>("cross");
  const [b2p, setB2p] = useState(false);
  const { address } = useAccount();
  const pos = useCreditPosition(address);

  return (
    <div>
      <PageHeader eyebrow="Stock & crypto credit" title="Credit">
        <Tabs
          label="Credit markets"
          value={tab}
          onChange={setTab}
          tabs={[
            { id: "cross", label: "Cross-Collateral" },
            { id: "lp", label: "LP Collateral" },
            { id: "fixed", label: "Fixed-Rate P2P" },
          ]}
        />
      </PageHeader>
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === "cross" && (
          <div className="space-y-5">
            {pos.position && (
              <Card title="Your credit account">
                <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
                  <Stat label="Debt" value={`${formatUnitsFixed(pos.position.debtUsdg, 6, 2)} USDG`} />
                  <Stat label="Debt (USD)" value={`$${formatFixed(pos.position.totalDebtUsdWad, 18, 2)}`} />
                  <Stat label="Borrow power" value={`$${formatFixed(pos.position.borrowPowerUsdWad, 18, 2)}`} />
                  <Stat label="Health factor" value={<HealthValue hfWad={pos.position.debtUsdg === 0n ? null : pos.position.healthFactorWad} />} />
                </div>
              </Card>
            )}
            <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_400px]">
              <Card title="Collateral markets · live on chain 4663">
                <StockStatusTable />
              </Card>
              <Card
                title="Credit actions"
                action={
                  <div className="flex shrink-0 gap-2 whitespace-nowrap">
                    <Link href="/swap" className="inline-flex min-h-[36px] items-center rounded-md border border-border px-3 text-xs font-semibold text-muted hover:text-fg">
                      Swap
                    </Link>
                    <Button variant="secondary" className="min-h-[36px] px-3 text-xs" onClick={() => setB2p(true)}>
                      Borrow-to-Perps
                    </Button>
                  </div>
                }
              >
                <DepositBorrowForm />
              </Card>
            </div>
            <HealthSimulator />
          </div>
        )}
        {tab === "lp" && <LpCollateral />}
        {tab === "fixed" && <FixedP2P />}
      </div>
      <BorrowToPerpsModal open={b2p} onClose={() => setB2p(false)} />
    </div>
  );
}
