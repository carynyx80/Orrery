import type { Metadata } from "next";
import { SwapPanel } from "@/components/swap/SwapPanel";
import { PageHeader } from "@/components/trade/fields";

export const metadata: Metadata = { title: "Swap" };

export default function SwapPage() {
  return (
    <main className="mx-auto w-full max-w-[1400px] px-4 py-8 md:px-6">
      <div className="mx-auto max-w-5xl">
        <PageHeader eyebrow="Verified Robinhood Chain tokens" title="Swap" />
      </div>
      <SwapPanel />
    </main>
  );
}
