import type { Metadata } from "next";
import { EarnVault } from "@/components/earn/EarnVault";
import { PageHeader } from "@/components/trade/fields";

export const metadata: Metadata = { title: "Earn" };

export default function EarnPage() {
  return (
    <main className="mx-auto w-full max-w-[1400px] px-4 py-8 md:px-6">
      <PageHeader eyebrow="USDG liquidity vault" title="Earn" />
      <EarnVault />
    </main>
  );
}
